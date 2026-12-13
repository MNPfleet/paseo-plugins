import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { decryptLinkRpc, encryptLinkRpc, getLinkConfigRpc } from "../shared/link";
import { openExternal } from "./web";

export function LinkSurface({ theme, layout }: PluginSurfaceProps) {
  const callEncrypt = useRpc(encryptLinkRpc);
  const callDecrypt = useRpc(decryptLinkRpc);
  const callConfig = useRpc(getLinkConfigRpc);

  const [url, setUrl] = useState("/PAP/issues/PAP-1");
  const [hours, setHours] = useState("24");
  const [token, setToken] = useState<string | null>(null);
  const [encryptedUrl, setEncryptedUrl] = useState<string | null>(null);
  const [lanUrl, setLanUrl] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [cfg, setCfg] = useState<any>(null);
  const [decryptInput, setDecryptInput] = useState("");
  const [decryptResult, setDecryptResult] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const c: any = (theme as any).colors || {};
  const bg = c.background ?? c.surface0 ?? "#F7F6F2";
  const surface = c.surface ?? "#FFFFFF";
  const border = c.border ?? "#E8E5DF";
  const text = c.foreground ?? "#1C1B1A";
  const muted = c.foregroundMuted ?? "#75706A";
  const accent = c.accent ?? "#2F6F5E";

  const fetchConfig = useCallback(async () => {
    try {
      const r: any = await callConfig({});
      setCfg(r);
    } catch {}
  }, [callConfig]);

  useEffect(() => { fetchConfig(); }, [fetchConfig]);

  const onEncrypt = useCallback(async () => {
    setErr(null);
    try {
      const r: any = await callEncrypt({ url: url.trim(), expiryHours: Number(hours) || 24 });
      setToken(r.token);
      setEncryptedUrl(r.encryptedUrl);
      setLanUrl(r.lanUrl || null);
      setExpiresAt(r.expiresAt);
      setDecryptInput(r.token);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }, [callEncrypt, url, hours]);

  const onDecrypt = useCallback(async () => {
    setErr(null);
    setDecryptResult(null);
    try {
      const t = decryptInput.trim();
      if (!t) return;
      // allow full URL input - extract token after /p/
      let tok = t;
      const m = t.match(/\/p\/([^?#]+)/);
      if (m) tok = decodeURIComponent(m[1]);
      const r: any = await callDecrypt({ token: tok });
      if (r.valid) setDecryptResult(r.url);
      else setDecryptResult(`Invalid: ${r.message || "expired"}`);
    } catch (e: any) { setErr(String(e?.message || e)); }
  }, [callDecrypt, decryptInput]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: bg }} contentContainerStyle={{ padding: layout.compact ? 12 : 16, gap: 12 }}>
      <View style={{ backgroundColor: surface, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: border, gap: 6 }}>
        <Text style={{ color: text, fontSize: 16, fontWeight: "700" }}>Paperclip Encrypted Link</Text>
        <Text style={{ color: muted, fontSize: 12 }}>Like paseo app.sh — encrypt a Paperclip URL, open on phone browser via LAN or localhost. AES-256-GCM + expiry.</Text>
        {cfg ? (
          <View style={{ gap: 2 }}>
            <Text style={{ color: muted, fontSize: 11 }}>Paperclip base: {cfg.paperclipBase || "—"} · Key: {cfg.keyExists ? "exists" : "will be created"} · Port: {cfg.port}</Text>
            <Text style={{ color: muted, fontSize: 11 }}>Local: {cfg.localUrl || "—"}</Text>
            <Text style={{ color: muted, fontSize: 11 }}>LAN (phone): {cfg.lanUrl || "—"} (use if phone on same WiFi)</Text>
          </View>
        ) : null}
      </View>

      <View style={{ backgroundColor: surface, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: border, gap: 8 }}>
        <Text style={{ color: text, fontSize: 13, fontWeight: "700" }}>Encrypt</Text>
        <TextInput value={url} onChangeText={setUrl} placeholder="/PAP/issues/PAP-224 or https://app.paperclip.ing/..." placeholderTextColor={muted} style={{ backgroundColor: bg, borderWidth: 1, borderColor: border, color: text, borderRadius: 8, paddingHorizontal: 10, minHeight: 38, fontSize: 13 }} />
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
          <Text style={{ color: muted, fontSize: 11 }}>Expiry hours:</Text>
          <TextInput value={hours} onChangeText={setHours} keyboardType="numeric" style={{ backgroundColor: bg, borderWidth: 1, borderColor: border, color: text, borderRadius: 8, paddingHorizontal: 10, minHeight: 32, width: 60, fontSize: 13, textAlign: "center" }} />
          <Pressable onPress={onEncrypt} style={{ backgroundColor: accent, paddingHorizontal: 16, minHeight: 36, borderRadius: 8, justifyContent: "center" }}>
            <Text style={{ color: "#fff", fontSize: 13, fontWeight: "700" }}>Encrypt</Text>
          </Pressable>
        </View>
        {err ? <Text style={{ color: "#E5484D", fontSize: 11 }}>{err}</Text> : null}
        {token ? (
          <View style={{ gap: 6, marginTop: 4 }}>
            <Text style={{ color: muted, fontSize: 11 }}>Expires: {expiresAt ? new Date(expiresAt).toLocaleString() : "—"}</Text>
            <Text style={{ color: text, fontSize: 11, fontFamily: "monospace" }} selectable>Token: {token.slice(0, 32)}…{token.slice(-8)}</Text>
            <Text style={{ color: text, fontSize: 11, fontFamily: "monospace" }} selectable>Local: {encryptedUrl}</Text>
            {lanUrl ? <Text style={{ color: text, fontSize: 11, fontFamily: "monospace" }} selectable>Phone LAN: {lanUrl}</Text> : null}
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              {encryptedUrl ? <Pressable onPress={() => openExternal(encryptedUrl!)} style={{ backgroundColor: surface, borderWidth: 1, borderColor: border, paddingHorizontal: 12, minHeight: 32, borderRadius: 8, justifyContent: "center" }}><Text style={{ color: text, fontSize: 12 }}>Open local</Text></Pressable> : null}
              {lanUrl ? <Pressable onPress={() => openExternal(lanUrl!)} style={{ backgroundColor: surface, borderWidth: 1, borderColor: border, paddingHorizontal: 12, minHeight: 32, borderRadius: 8, justifyContent: "center" }}><Text style={{ color: text, fontSize: 12 }}>Open LAN</Text></Pressable> : null}
            </View>
            <Text style={{ color: muted, fontSize: 10, lineHeight: 13 }}>Phone on same WiFi: open the LAN URL — it will 302 to Paperclip if token valid & not expired. Share the LAN URL or token.</Text>
          </View>
        ) : null}
      </View>

      <View style={{ backgroundColor: surface, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: border, gap: 8 }}>
        <Text style={{ color: text, fontSize: 13, fontWeight: "700" }}>Decrypt / Test</Text>
        <TextInput value={decryptInput} onChangeText={setDecryptInput} placeholder="paste token or full /p/<token> URL" placeholderTextColor={muted} style={{ backgroundColor: bg, borderWidth: 1, borderColor: border, color: text, borderRadius: 8, paddingHorizontal: 10, minHeight: 38, fontSize: 11, fontFamily: "monospace" }} multiline />
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Pressable onPress={onDecrypt} style={{ backgroundColor: accent, paddingHorizontal: 16, minHeight: 36, borderRadius: 8, justifyContent: "center" }}>
            <Text style={{ color: "#fff", fontSize: 13, fontWeight: "700" }}>Decrypt</Text>
          </Pressable>
          {decryptResult && decryptResult.startsWith("http") ? <Pressable onPress={() => openExternal(decryptResult!)} style={{ backgroundColor: surface, borderWidth: 1, borderColor: border, paddingHorizontal: 12, minHeight: 36, borderRadius: 8, justifyContent: "center" }}><Text style={{ color: text, fontSize: 12 }}>Open Paperclip</Text></Pressable> : null}
        </View>
        {decryptResult ? <Text style={{ color: decryptResult.startsWith("http") ? text : "#E5484D", fontSize: 11, fontFamily: "monospace" }} selectable>{decryptResult}</Text> : null}
      </View>
    </ScrollView>
  );
}
