// The preview's config answer: the editor origins the bridge accepts and the bundle id the preview node
// reports for its bundle. Loaded as a separate chunk from bridge.ts so the bridge entry stays within its size budget.
export interface BridgeConfig {
  readonly editorOrigins: string[];
  readonly bundleId: string | null;
}

/** Reads GET /__preview/config. Returns null after logging when the route fails or its answer is not the config shape. */
export async function fetchConfig(
  fetchImpl: typeof fetch,
): Promise<BridgeConfig | null> {
  try {
    const response = await fetchImpl('/__preview/config', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (response.status !== 200) {
      throw new Error(`/__preview/config answered ${response.status}`);
    }
    const body: unknown = await response.json();
    if (!isConfig(body)) {
      throw new Error('/__preview/config is not { editorOrigins: string[] }');
    }
    return {
      editorOrigins: body.editorOrigins.filter(isExactOrigin),
      bundleId: typeof body.bundleId === 'string' ? body.bundleId : null,
    };
  } catch (error) {
    console.error(
      '[preview-bridge] no editor origins; the bridge stays off',
      error,
    );
    return null;
  }
}

function isConfig(
  value: unknown,
): value is { editorOrigins: string[]; bundleId?: unknown } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'editorOrigins' in value &&
    isStringArray(value.editorOrigins)
  );
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'string')
  );
}

/** True for an http or https origin written exactly as `URL` would print it, such as `https://a.example:8443`. */
function isExactOrigin(text: string): boolean {
  try {
    const url = new URL(text);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.origin === text
    );
  } catch {
    return false;
  }
}
