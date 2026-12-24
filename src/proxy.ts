import { NextResponse, type NextRequest } from 'next/server';

function cleanHostSpec(raw: string | undefined): string {
  if (!raw) return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
}

function matchesDomain(reqHost: string, configured: string): boolean {
  if (!configured || !reqHost) return false;
  const hostLower = reqHost.toLowerCase();
  if (configured.includes(':')) {
    return hostLower === configured;
  }
  const hostnameOnly = hostLower.replace(/:\d+$/, '');
  return hostnameOnly === configured;
}

const ADMIN_ONLY_PREFIXES = [
  '/admin',
  '/api/admin',
  '/api/key/admin',
  '/api/accounts',
  '/api/stream',
  '/api/demo',
  '/api/reset',
  '/api/script',
  '/api/info',
];

function isAdminOnlyPath(pathname: string): boolean {
  return ADMIN_ONLY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function proxy(request: NextRequest) {
  const userDomain = cleanHostSpec(process.env.USER_DOMAIN);
  const adminDomain = cleanHostSpec(process.env.ADMIN_DOMAIN);

  if (!userDomain && !adminDomain) {
    return NextResponse.next();
  }

  const reqHost =
    request.headers.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    request.headers.get('host') ||
    '';

  const isAdminHost = matchesDomain(reqHost, adminDomain);
  const isUserHost = matchesDomain(reqHost, userDomain);
  const { pathname } = request.nextUrl;

  if (isAdminHost && !isUserHost) {
    if (pathname === '/') {
      const proto =
        request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
        request.nextUrl.protocol.replace(':', '') ||
        'http';
      const targetUrl =
        reqHost && !reqHost.startsWith('0.0.0.0')
          ? new URL('/admin', `${proto}://${reqHost}`)
          : new URL('/admin', request.url);
      return NextResponse.redirect(targetUrl);
    }
    return NextResponse.next();
  }

  if (isUserHost && !isAdminHost) {
    if (isAdminOnlyPath(pathname)) {
      if (pathname.startsWith('/api/')) {
        return NextResponse.json({ ok: false, error: 'Not found' }, { status: 404 });
      }
      return new NextResponse('Not Found', { status: 404 });
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
