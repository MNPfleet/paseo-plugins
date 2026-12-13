// Host playback bridge (Paseo >= 0.11).
//
// Plugin client surfaces only receive { theme, host, layout, navigation } props, while
// `playAudio` lives on the PluginClientContext handed to contribute(). index.client.tsx
// registers it here so client components can play RPC-returned audio (e.g. piper wav)
// on any platform — the client bundle may only `require` the host whitelist, so
// expo-audio / expo-av / any other native module is unavailable in client code.
type HostPlayAudio = (source: { base64: string; mimeType: string }) => Promise<void>;

let hostPlayAudio: HostPlayAudio | null = null;

export function registerHostPlayAudio(playAudio: HostPlayAudio | null): void {
  hostPlayAudio = playAudio;
}

export function hasHostPlayAudio(): boolean {
  return hostPlayAudio !== null;
}

/** Plays base64 audio through the Paseo host; rejects when unavailable or playback fails. */
export function playHostAudio(base64: string, mimeType: string): Promise<void> {
  if (!hostPlayAudio)
    return Promise.reject(new Error("host playAudio not available (requires Paseo >= 0.11)"));
  return hostPlayAudio({ base64, mimeType });
}
