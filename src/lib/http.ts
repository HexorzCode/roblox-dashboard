export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Authorization, X-Worker-Secret, X-HexaHub-Key, X-HexaHub-Hwid, X-HexaHub-ClientId',
};

export function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

export function textResponse(
  text: string,
  status = 200,
  contentType = 'text/plain; charset=utf-8'
): Response {
  return new Response(text, {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': contentType,
    },
  });
}

export function optionsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}
