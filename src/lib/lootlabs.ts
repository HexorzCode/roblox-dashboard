export interface LootLabsRedirectResult {
  url: string;
  usedEncryptor: boolean;
  warning?: string;
}

function appendQuery(baseUrl: string, key: string, value: string): string {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${sep}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}

/**
 * Builds a LootLabs redirect URL with optional Anti-Bypass Redirect API (`url_encryptor`).
 * Docs: https://creators.lootlabs.gg/api/public/url_encryptor
 */
export async function buildLootLabsRedirectUrl(
  destinationUrl: string,
  sid: string
): Promise<LootLabsRedirectResult> {
  const baseLink = (process.env.LOOTLABS_BASE_LINK || '').trim();
  const apiToken = (process.env.LOOTLABS_API_TOKEN || '').trim();

  if (!baseLink) {
    throw new Error('LOOTLABS_BASE_LINK belum dikonfigurasi di environment variables.');
  }

  let target = appendQuery(baseLink, 'puid', sid);

  if (apiToken) {
    try {
      const apiUrl = new URL('https://creators.lootlabs.gg/api/public/url_encryptor');
      apiUrl.searchParams.set('destination_url', destinationUrl);
      apiUrl.searchParams.set('api_token', apiToken);

      const res = await fetch(apiUrl.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      });

      if (res.ok) {
        const json = (await res.json()) as {
          type?: string;
          message?: string;
          data?: string;
        };
        const encrypted =
          typeof json.message === 'string' && json.message.length > 0 && json.type !== 'error'
            ? json.message
            : typeof json.data === 'string' && json.data.length > 0
              ? json.data
              : null;

        if (encrypted) {
          target = appendQuery(target, 'data', encrypted);
          return { url: target, usedEncryptor: true };
        }
      }
      return {
        url: target,
        usedEncryptor: false,
        warning: `LootLabs url_encryptor fallback (HTTP ${res.status}).`,
      };
    } catch (err) {
      return {
        url: target,
        usedEncryptor: false,
        warning: `LootLabs url_encryptor error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  return { url: target, usedEncryptor: false };
}
