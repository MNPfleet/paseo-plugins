import type { PluginSurfaceProps, PluginWorkspacePanelProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { useRpc, useAgent, useWorkspace } from "@getpaseo/plugin/client";
import { playHostAudio } from "./playback";
// Explicit client hooks/types (0.8 migration): useRpc/useAgent/useWorkspace + PluginWorkspacePanelProps
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshControl, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import {
  dashboardHealth,
  dashboardSystemInfo,
  dashboardServices,
  dashboardSystemServices,
  dashboardRestartService,
  dashboardContainers,
  dashboardContainerAction,
  dashboardGpu,
  dashboardOllama,


  dashboardBrief,
  dashboardSpeak,
  dashboardControlCenter,
  dashboardWorkspaces,
  dashboardComfyuiStats,
  dashboardVpnStatus,
  dashboardVpnSwitch,
  dashboardVpnHistory,
  dashboardWorktreeMap,
} from "../shared/contracts.shared";

type Tab = "overview"|"brief"|"worktree";

function formatVpnDuration(totalSecs: number): string {
  const s = Math.max(0, Math.floor(totalSecs || 0));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m${s % 60 ? ` ${s % 60}s` : ""}`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h${m % 60 ? ` ${m % 60}m` : ""}`;
  return `${Math.floor(h / 24)}d${h % 24 ? ` ${h % 24}h` : ""}`;
}

function formatVpnTime(iso: string | null): string {
  if (!iso) return "now";
  const d = new Date(iso);
  if (!isFinite(d.getTime())) return "—";
  try {
    return d.toLocaleString([], { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
  } catch { return d.toISOString().slice(0, 16).replace("T", " "); }
}

function VpnTimelineSection({ title, segments, maxItems, t, S }: { title: string; segments: any[] | undefined; maxItems?: number; t: any; S: any }) {
  const shown = maxItems && segments ? segments.slice(0, maxItems) : segments;
  return (
    <View style={{ marginTop: 4 }}>
      <Text style={[S.small, { fontWeight: "700", marginBottom: 3 }]}>{title}</Text>
      {!shown ? <Text style={S.small}>Loading…</Text> : shown.length === 0 ? <Text style={S.small}>No sessions in window</Text> : shown.map((s: any, i: number) => (
        <View key={`${s.profile}-${s.startedAt}-${i}`} style={[S.rsb, { backgroundColor: s.ongoing ? t.success + "14" : t.surface, borderRadius: 6, padding: 4, borderWidth: 1, borderColor: s.ongoing ? t.success + "60" : t.border, marginBottom: 3 }]}>
          <View style={[S.chip, { backgroundColor: s.ongoing ? t.success : t.surface2, borderColor: s.ongoing ? t.success : t.border }]}>
            <Text style={{ fontSize: 11, fontWeight: "700", color: s.ongoing ? t.bg : t.text }}>{s.profile}</Text>
          </View>
          <View style={[S.flex1, { marginLeft: 8 }]}>
            <Text style={[S.small, { color: t.text }]} numberOfLines={1}>{formatVpnTime(s.startedAt)} → {s.ongoing ? "ongoing" : formatVpnTime(s.endedAt)}</Text>
            <Text style={S.small} numberOfLines={1}>on {formatVpnDuration(s.durationSecs)}{s.endedBy && !s.ongoing ? ` • → ${s.endedBy}` : ""}</Text>
          </View>
        </View>
      ))}
    </View>
  );
}

function formatLastAccess(iso?: string, rel?: string): string | undefined {
  if (rel) return rel;
  if (!iso) return undefined;
  const ts = new Date(iso).getTime();
  if (!isFinite(ts)) return undefined;
  const diffMs = Date.now() - ts;
  if (diffMs < 0) return 'just now';
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `${day}d ago`;
  const mon = Math.floor(day / 30);
  if (mon < 12) return `${mon}mo ago`;
  return `${Math.floor(mon / 12)}y ago`;
}

const Badge = React.memo(function Badge({ status, t, S }: { status: string; t: any; S: any }) {
  const c = status==="running"||status==="ok"||status==="healthy"||status==="active" ? t.success : status==="degraded"||status==="warn" ? t.warn : t.error;
  if(status==="stopped"||status==="failed") return <View style={[S.badge,{backgroundColor: status==="failed"?t.error:t.warn}]}><Text style={S.badgeT}>{status.toUpperCase()}</Text></View>;
  return <View style={[S.badge,{backgroundColor:c}]}><Text style={S.badgeT}>{status.toUpperCase()}</Text></View>;
});

export function DashboardSurface({ theme, layout }: PluginSurfaceProps) {
  const [tab, setTab] = useState<Tab>("overview");
  const [refreshing, setRefreshing] = useState(false);

  // RPCs
  const healthRpc = useRpc(dashboardHealth);
  const sysRpc = useRpc(dashboardSystemInfo);
  const servicesRpc = useRpc(dashboardServices);
  const sysServicesRpc = useRpc(dashboardSystemServices);
  const restartRpc = useRpc(dashboardRestartService);
  const containersRpc = useRpc(dashboardContainers);
  const containerActionRpc = useRpc(dashboardContainerAction);
  const gpuRpc = useRpc(dashboardGpu);
  const ollamaRpc = useRpc(dashboardOllama);

  const briefRpc = useRpc(dashboardBrief);
  const speakRpc = useRpc(dashboardSpeak);

  const ccRpc = useRpc(dashboardControlCenter);
  const workspacesRpc = useRpc(dashboardWorkspaces);
  const comfyRpc = useRpc(dashboardComfyuiStats);
  const vpnStatusRpc = useRpc(dashboardVpnStatus);
  const vpnSwitchRpc = useRpc(dashboardVpnSwitch);
  const vpnHistoryRpc = useRpc(dashboardVpnHistory);
  const worktreeMapRpc = useRpc(dashboardWorktreeMap);

  // Data
  const [health, setHealth] = useState<any>(null);
  const [sys, setSys] = useState<any>(null);
  const [services, setServices] = useState<any[]>([]);
  const [sysServices, setSysServices] = useState<any[]>([]);
  const [containers, setContainers] = useState<any[]>([]);
  const [gpu, setGpu] = useState<any>(null);
  const [ollama, setOllama] = useState<any>(null);

  const [brief, setBrief] = useState<any>(null);
  const [expandedBrief, setExpandedBrief] = useState<"morning"|"tech"|"weekly"|null>(null);
  const [selectedBriefName, setSelectedBriefName] = useState<string | null>(null);
  const [expandedMoreBrief, setExpandedMoreBrief] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakError, setSpeakError] = useState<string | null>(null);

  const [cc, setCC] = useState<any>(null);
  const [workspaces, setWorkspaces] = useState<any[]>([]);

  const [busy, setBusy] = useState<string | null>(null);
  const [worktreeMap, setWorktreeMap] = useState<any>(null);
  const [wtTab, setWtTab] = useState<"workspaces"|"worktrees"|"projects"|"coordinators"|"agents">("workspaces");
  const [wtProjectFilter, setWtProjectFilter] = useState<string | null>(null);
  const [wtIsolationFilter, setWtIsolationFilter] = useState<"worktree"|"local"|null>(null);
  const [expandedHealth, setExpandedHealth] = useState(false);
  const [expandedSystemDetail, setExpandedSystemDetail] = useState(false);
  const [expandedService, setExpandedService] = useState<string | null>(null);
  const [showPaseoStack, setShowPaseoStack] = useState(false);
  const [showProtocols, setShowProtocols] = useState(false);
  const [showContainers, setShowContainers] = useState(false);
  const [expandedProtocol, setExpandedProtocol] = useState<string | null>(null);
  const [comfy, setComfy] = useState<any>(null);
  const [expandedComfy, setExpandedComfy] = useState(false);
  const [showBottomBanners, setShowBottomBanners] = useState(false);
  const [vpnStatus, setVpnStatus] = useState<any>(null);
  const [vpnSwitching, setVpnSwitching] = useState(false);
  const [vpnPanel, setVpnPanel] = useState<"space" | "host" | null>(null);
  const [vpnHistory, setVpnHistory] = useState<any>(null);
  const [vpnHistHours, setVpnHistHours] = useState<24 | 40>(24);

  const t = useMemo(() => {
    const c:any = (theme as any).colors || {};
    return {
      bg: c.background ?? c.surface0 ?? "#0F111A",
      surface: c.surface ?? c.surface1 ?? "#1E1F2E",
      surface2: c.surface2 ?? "#2C2E42",
      text: c.foreground ?? "#E8E6E3",
      muted: c.foregroundMuted ?? "#9B9AAE",
      border: c.border ?? "#33354C",
      success: c.statusSuccess ?? "#8BBF6A",
      warn: c.statusWarning ?? "#D4B87C",
      error: c.statusDanger ?? "#D4897C",
      accent: c.accent ?? "#5BBFB5",
    };
  }, [theme]);

  // Overview fetches: core always, bottom banners lazy (only when Control Center expanded)
  const fetchOverviewCore = useCallback(async () => {
    const [healthR, sysR, gpuR, ollamaR, ccR, comfyR, vpnR] = await Promise.allSettled([
      healthRpc({}).catch(() => null),
      sysRpc({}).catch(() => null),
      gpuRpc({}).catch(() => null),
      ollamaRpc({}).catch(() => null),
      ccRpc({}).catch(() => null),
      comfyRpc({}).catch(() => null),
      vpnStatusRpc({}).catch(() => null),
    ]);
    const h = healthR.status === "fulfilled" ? healthR.value : null;
    const s = sysR.status === "fulfilled" ? sysR.value : null;
    const g = gpuR.status === "fulfilled" ? gpuR.value : null;
    const o = ollamaR.status === "fulfilled" ? ollamaR.value : null;
    const c = ccR.status === "fulfilled" ? ccR.value : null;
    const cf = comfyR.status === "fulfilled" ? comfyR.value : null;
    const v = vpnR.status === "fulfilled" ? vpnR.value : null;
    setHealth(h); setSys(s); setGpu(g); setOllama(o);
    setCC(c); setComfy(cf); setVpnStatus(v);
  }, [healthRpc, sysRpc, gpuRpc, ollamaRpc, ccRpc, comfyRpc, vpnStatusRpc]);
  const fetchBottomBanners = useCallback(async () => {
    const [svcR, sysSvcR, ctrR, wsR] = await Promise.allSettled([
      servicesRpc({}).catch(() => null),
      sysServicesRpc({}).catch(() => null),
      containersRpc({}).catch(() => null),
      workspacesRpc({}).catch(() => null),
    ]);
    const svc = svcR.status === "fulfilled" ? svcR.value ?? [] : [];
    const sysSvc = sysSvcR.status === "fulfilled" ? sysSvcR.value ?? [] : [];
    const ctr = ctrR.status === "fulfilled" ? ctrR.value ?? [] : [];
    const ws = wsR.status === "fulfilled" ? wsR.value ?? [] : [];
    setServices(svc); setSysServices(sysSvc); setContainers(ctr); setWorkspaces(ws);
  }, [servicesRpc, sysServicesRpc, containersRpc, workspacesRpc]);
  const fetchOverview = useCallback(async () => {
    await fetchOverviewCore();
    if (showBottomBanners) await fetchBottomBanners();
  }, [fetchOverviewCore, fetchBottomBanners, showBottomBanners]);

  const fetchBrief = useCallback(async (name?: string) => {
    try {
      const res:any = await briefRpc(name ? { name } : {});
      if (name) {
        // merge selectedBrief into existing brief without losing other fields
        setBrief((prev:any)=> ({ ...(prev||{}), ...res, selectedBrief: res.selectedBrief }));
        if(res.selectedBrief) setExpandedMoreBrief(res.selectedBrief.id);
      } else {
        setBrief(res);
      }
    } catch {}
  }, [briefRpc]);

  const fetchWorktreeMap = useCallback(async () => { try { const r:any = await worktreeMapRpc({}); setWorktreeMap(r); } catch {} }, [worktreeMapRpc]);
  const fetchVpnHistory = useCallback(async (hours: number) => {
    try { const r: any = await vpnHistoryRpc({ hours }); setVpnHistory(r); } catch {}
  }, [vpnHistoryRpc]);
  // Lazy timeline: fetch only when a VPN panel is open
  useEffect(() => {
    if (vpnPanel) fetchVpnHistory(vpnHistHours);
  }, [vpnPanel, vpnHistHours, fetchVpnHistory]);

  // Initial overview core
  useEffect(()=>{ fetchOverviewCore(); }, [fetchOverviewCore]);
  // Lazy bottom banners: fetch only when Control Center expanded
  useEffect(()=>{
    if (tab==="overview" && showBottomBanners) { fetchBottomBanners(); }
  }, [showBottomBanners, tab, fetchBottomBanners]);
  // Tab-specific lazy + interval only when tab visible
  useEffect(()=>{
    if (tab==="overview") {
      fetchOverviewCore();
      if (showBottomBanners) fetchBottomBanners();
      const id=setInterval(()=>{ fetchOverviewCore(); if(showBottomBanners) fetchBottomBanners(); }, 15000);
      return ()=>clearInterval(id);
    }
    if (tab==="brief") { fetchBrief(); const id=setInterval(fetchBrief, 30000); return ()=>clearInterval(id); }
    if (tab==="worktree") { fetchWorktreeMap(); const id=setInterval(fetchWorktreeMap, 15000); return ()=>clearInterval(id); }
  }, [tab, fetchOverviewCore, fetchBottomBanners, showBottomBanners, fetchBrief, fetchWorktreeMap]);

  const onRefresh = useCallback(async ()=>{
    setRefreshing(true);
    try{
      if(tab==="overview") { await fetchOverviewCore(); if(showBottomBanners) await fetchBottomBanners(); }
      else if(tab==="brief") await fetchBrief();
      else if(tab==="worktree") await fetchWorktreeMap();
    } finally{ setRefreshing(false); }
  }, [tab, fetchOverviewCore, fetchBottomBanners, showBottomBanners, fetchBrief, fetchWorktreeMap]);

  const handleRestart = async (name:string)=>{
    setBusy(name); try{ await restartRpc({name}); setTimeout(fetchBottomBanners, 1500);} catch{} finally{ setTimeout(()=>setBusy(null), 1600); }
  };
  const handleContainer = async (name:string, action:"start"|"stop"|"restart")=>{
    setBusy(name+action); try{ await containerActionRpc({name, action}); setTimeout(fetchBottomBanners, 1200);} catch{} finally{ setTimeout(()=>setBusy(null),1300); }
  };
  const handleVpnSwitch = async (profile:string)=>{
    setVpnSwitching(true); setBusy("vpn-"+profile);
    try {
      const result = await vpnSwitchRpc({ profile: profile as any });
      if (result.success) {
        // Refresh status + timeline after switch
        setTimeout(async () => { try { setVpnStatus(await vpnStatusRpc({})); } catch {} try { const r: any = await vpnHistoryRpc({ hours: vpnHistHours }); setVpnHistory(r); } catch {} }, 1500);
      }
    } catch {} finally { setTimeout(()=>{ setVpnSwitching(false); setBusy(null); }, 1600); }
  };

  const handleSpeak = useCallback(async (text:string)=>{
    const clean = text.replace(/[#*_`>\-\[\]]/g," ").replace(/\s+/g," ").slice(0,3600);
    setSpeakError(null);
    // keep ref to current sound for stop
    const w:any = typeof window!=="undefined"? window: null;
    try{
      if(isSpeaking){
        try{ (global as any).__dashboardSound?.unloadAsync?.(); }catch{}
        try{ (global as any).__dashboardSound?.stopAsync?.(); }catch{}
        try{ w?.speechSynthesis?.cancel(); }catch{}
        setIsSpeaking(false); return;
      }
      if(!clean.trim()){ setSpeakError("Nothing to read"); return; }
      setIsSpeaking(true);
      // Use piper local (paseo-speak like) via dashboardSpeak — returns base64 wav, no other server
      const res:any = await speakRpc({ text: clean });
      if(!res.success || !res.audioBase64){
        setIsSpeaking(false);
        setSpeakError(res.message || "paseo-speak failed — no audio");
        return;
      }
      setSpeakError(null);
      const uri = `data:${res.mimeType||'audio/wav'};base64,${res.audioBase64}`;
      // Host playback (Paseo >= 0.11): client bundles may only require the host module
      // whitelist, so expo-audio/expo-av can neither bundle nor resolve here. playAudio
      // plays on the device running this client (web, Electron, iOS, Android).
      let fail = "";
      try{
        await playHostAudio(res.audioBase64, res.mimeType||'audio/wav');
        setIsSpeaking(false);
        return;
      } catch(e:any){ fail = "Audio play failed: "+String(e?.message||e).slice(0,100); }
      if(w && w.Audio){
        try{
          const audio = new w.Audio(uri);
          (global as any).__dashboardSound = audio;
          audio.onended = ()=> setIsSpeaking(false);
          audio.onerror = (e:any)=> { setIsSpeaking(false); setSpeakError("Audio play error"); };
          await audio.play();
          setSpeakError(null);
          return;
        } catch(e:any){ fail = "Audio play failed: "+String(e.message||e).slice(0,100); }
      }
      setIsSpeaking(false);
      setSpeakError(fail || "No audio player available (host playAudio / Web Audio both failed) — check Paseo app audio permission");
    } catch(e:any){ setIsSpeaking(false); setSpeakError(String(e?.message||e).slice(0,120)); }
  }, [isSpeaking, speakRpc]);

  // Text for the Read buttons: label each section, skip failed ("Error...")/placeholder content.
  const readBriefText = useCallback((kind:"all"|"morning"|"tech"|"weekly"|"selected")=>{
    const s:any = brief;
    if(!s) return "";
    const clean = (v:any)=> typeof v==="string" && v.trim() && !v.startsWith("Error") && !v.startsWith("No weekly brief") ? v : "";
    const sec = (label:string, v:any)=>{ const c = clean(v); return c ? `${label}. ${c}` : ""; };
    if(kind==="morning") return sec("Morning Digest", s.morningDigest);
    if(kind==="tech") return sec("Tech Briefings", s.techBrief);
    if(kind==="weekly") return sec("Weekly Brief", s.weeklyBrief);
    if(kind==="selected") return s.selectedBrief?.content ? sec(s.selectedBrief.name||"Selected Brief", s.selectedBrief.content) : "";
    const parts = [
      sec("Morning Digest", s.morningDigest),
      sec("Tech Briefings", s.techBrief),
      sec("Weekly Brief", s.weeklyBrief),
      s.selectedBrief?.content ? sec(s.selectedBrief.name||"Selected Brief", s.selectedBrief.content) : "",
    ].filter(Boolean);
    return parts.join(" ");
  }, [brief]);

  const S = useMemo(()=>({
    container:{ flex:1 as const, backgroundColor:t.bg, paddingTop: layout.compact?4:0 },
    tabBar:{ flexDirection:"row" as const, backgroundColor:t.surface, borderBottomWidth:1, borderBottomColor:t.border, paddingVertical: 0 },
    tab:{ paddingVertical: layout.compact?7:6, paddingHorizontal: layout.compact?10:10, borderBottomWidth: layout.compact?2:2, minWidth: layout.compact?62:60, minHeight: layout.compact?32:32, justifyContent:"center" as const, alignItems:"center" as const },
    tabText:{ fontSize: layout.compact?11:11, fontWeight:"700" as const },
    card:{ backgroundColor:t.surface, borderRadius: layout.compact?0:10, padding: layout.compact?14:12, marginHorizontal: layout.compact?0:10, marginVertical: layout.compact?4:6, marginBottom: layout.compact?1:8, borderBottomWidth: layout.compact?1:0, borderBottomColor: t.border, borderWidth:0, shadowOpacity: 0 },
    cardH:{ fontSize: layout.compact?15:14, fontWeight:"800" as const, color:t.text, marginBottom: layout.compact?10:8 },
    row:{ flexDirection:"row" as const, justifyContent:"space-between" as const, alignItems:"center" as const, paddingVertical: layout.compact?10:7, borderBottomWidth:1, borderBottomColor:t.border+"30" },
    label:{ color:t.text, fontSize: layout.compact?14:13, flex:1, lineHeight: layout.compact?18:16 },
    value:{ color:t.muted, fontSize: layout.compact?14:13 },
    small:{ color:t.muted, fontSize: layout.compact?12:11, lineHeight: layout.compact?14:12 },
    badge:{ paddingHorizontal: layout.compact?8:7, paddingVertical: layout.compact?4:3, borderRadius:6 },
    badgeT:{ color:"white", fontSize: layout.compact?11:11, fontWeight:"700" as const },
    btn:{ paddingHorizontal: layout.compact?14:10, paddingVertical: layout.compact?10:6, borderRadius: layout.compact?8:6, justifyContent:"center" as const, alignItems:"center" as const, minHeight: layout.compact?44:30, minWidth: layout.compact?44:0 },
    btnT:{ color:"white", fontSize: layout.compact?12:11, fontWeight:"700" as const },
    mono:{ color:t.muted, fontSize: layout.compact?11:10, fontFamily:"monospace" as const, lineHeight: layout.compact?14:12 },
    chip:{ paddingHorizontal: layout.compact?10:8, paddingVertical: layout.compact?6:4, borderRadius:12, borderWidth:1, marginRight:6, minHeight: layout.compact?32:0 },
    cardHeader:{ flexDirection:"row" as const, justifyContent:"space-between" as const, alignItems:"center" as const, backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8 },
    iconCircle:{ width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center" as const, alignItems:"center" as const },
    tile:{ flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center" as const, borderWidth:1, borderColor:t.border },
    progressTrack:{ height:3, backgroundColor:t.surface2, borderRadius:2, marginTop:6, width:"100%" as const, overflow:"hidden" as const },
    h13:{ color:t.text, fontWeight:"700" as const, fontSize:13 },
    h14:{ color:t.text, fontWeight:"700" as const, fontSize:14 },
    r8:{ flexDirection:"row" as const, alignItems:"center" as const, gap:8, flex:1 },
    r4:{ flexDirection:"row" as const, alignItems:"center" as const, gap:4, marginBottom:2 },
    r10:{ flexDirection:"row" as const, alignItems:"center" as const, gap:10, flex:1 },
    panel:{ backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border },
    panel8:{ backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border },
    contentPanel:{ backgroundColor:t.bg, borderRadius:8, padding:12, borderWidth:1, borderColor:t.border, maxHeight:400 },
    summaryTile:{ flex:1, minWidth:80, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center" as const, borderWidth:1, borderColor:t.border },
    iconLgA:{ width:32, height:32, borderRadius:16, backgroundColor:t.accent+"22", justifyContent:"center" as const, alignItems:"center" as const },
    iconLg:{ width:32, height:32, borderRadius:16, justifyContent:"center" as const, alignItems:"center" as const },
    h16:{ color:t.text, fontWeight:"800" as const, fontSize:16 },
    h14b:{ color:t.text, fontWeight:"800" as const, fontSize:14 },
    tBold10:{ color:t.text, fontSize:10, fontWeight:'700' as const },
    rsb12:{ padding:12, flexDirection:"row" as const, justifyContent:"space-between" as const, alignItems:"center" as const },
    wrap4:{ flexDirection:'row' as const, flexWrap:'wrap' as const, gap:4 },
    previewInner:{ backgroundColor:t.bg, padding:10, borderRadius:6, borderWidth:1, borderColor:t.border+"40" },
    chip2:{ backgroundColor:t.surface2, borderWidth:1, borderColor:t.border, borderRadius:6, paddingHorizontal:6, paddingVertical:3 },
    s2panel:{ backgroundColor:t.surface2, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border },
    wrapAlign:{ flexDirection:'row' as const, flexWrap:'wrap' as const, alignItems:'center' as const, gap:2 },
    flex1:{ flex:1 },
    rsb:{ flexDirection:"row" as const, justifyContent:"space-between" as const, alignItems:"center" as const },
    rg8:{ flexDirection:"row" as const, gap:8 },
    rg6:{ flexDirection:"row" as const, gap:6 },
    mt8:{ marginTop:8 },
    mt12:{ marginTop:12 },
    dotBase:{ width:8, height:8, borderRadius:4 },
    scoreCircle:{ width:36, height:36, borderRadius:18, borderWidth:2, justifyContent:"center" as const, alignItems:"center" as const },
    iconCircle28:{ width:28, height:28, borderRadius:14, justifyContent:"center" as const, alignItems:"center" as const },
    progressBase:{ height:3, borderRadius:2 },
    briefHeader:{ padding:12, flexDirection:"row" as const, justifyContent:"space-between" as const, alignItems:"center" as const, margin:8, marginBottom:0, borderRadius:8, borderWidth:1 },
    flexRowCenter:{ flexDirection:"row" as const, alignItems:"center" as const },
    sectionSep:{ borderTopWidth:1, borderTopColor:t.border, paddingTop:8 },
    sectionSep10:{ borderTopWidth:1, borderTopColor:t.border, paddingTop:10 },
    pad12pt0:{ padding:12, paddingTop:0 },
    ph12pb12:{ paddingHorizontal:12, paddingBottom:12 },
    mhLayout:{ marginHorizontal: layout.compact?0:10 },
    rgc6:{ flexDirection:"row" as const, alignItems:"center" as const, gap:6 },
    rgc4:{ flexDirection:"row" as const, alignItems:"center" as const, gap:4 },
    rgc2:{ flexDirection:"row" as const, alignItems:"center" as const, gap:2 },
    flexMR8:{ flex:1, marginRight:8 },
    mb6:{ marginBottom:6 },
    rg4:{ flexDirection:"row" as const, gap:4 },
    gap4:{ gap:4 },
    mt4:{ marginTop:4 },
    mt6:{ marginTop:6 },
    rs:{ flexDirection:"row" as const, justifyContent:"space-between" as const },
    sepWrap:{ flexDirection:'row' as const, flexWrap:'wrap' as const, gap:6, marginBottom:8 },
    maxH380:{ maxHeight:380 },
    textSuccess13:{ color:t.success, fontWeight:"700" as const, fontSize:13 },
    textMuted13:{ color:t.muted, fontWeight:"700" as const, fontSize:13 },
    textAccent10:{ color:t.accent, fontWeight:"700" as const, fontSize:10 },
    textSemi13:{ color:t.text, fontWeight:"600" as const, fontSize:13 },
    textSemi14:{ color:t.text, fontWeight:"600" as const, fontSize:14 },
    textBold15:{ color:t.text, fontWeight:"800" as const, fontSize:15 },
    textSemi11:{ color:t.text, fontSize:11, fontWeight:'600' as const },
    textAccent10b:{ color:t.accent, fontSize:10, fontWeight:'700' as const },
    textMuted9:{ color:t.muted, fontSize:9 },
    textAccent10w:{ color:t.accent, fontSize:10, fontWeight:'700' as const },
    textWhite600:{ color: "white", fontSize:11, fontWeight:"600" as const },
    textMuted600:{ color: t.muted, fontSize:11, fontWeight:"600" as const },
    textError12:{ color:t.error, fontSize:12, fontWeight:"600" as const, flex:1 },
    textError12nf:{ color:t.error, fontSize:12, fontWeight:"600" as const },
    textBold11:{ color:t.text, fontSize:11, fontWeight:'700' as const },
    textSemi10:{ color:t.text, fontSize:10, fontWeight:'600' as const },
    rgc8:{ flexDirection:"row" as const, alignItems:"center" as const, gap:8 },
    text10:{ color:t.text, fontSize:10 },
    textDesc:{ color:t.text, fontSize:12, lineHeight:16 },
    textDescMt:{ color:t.text, fontSize:12, lineHeight:16, marginTop:6 },
    rsbpv2:{ flexDirection:"row" as const, justifyContent:"space-between" as const, paddingVertical:2 },
    rsbpv4:{ flexDirection:"row" as const, justifyContent:"space-between" as const, paddingVertical:4, borderBottomWidth:1, borderBottomColor:t.border+"30" },
    briefCardHeader:{ padding:10, flexDirection:"row" as const, justifyContent:"space-between" as const, alignItems:"center" as const },
    briefHeaderP12:{ padding:12, flexDirection:"row" as const, justifyContent:"space-between" as const, alignItems:"center" },
    loadingSpinner:{ width:40, height:40, borderRadius:20, backgroundColor:t.surface2, justifyContent:"center" as const, alignItems:"center" as const },
    centerPv24:{ alignItems:"center" as const, paddingVertical:24, gap:10 },
    chipBase:{ borderWidth:1, borderRadius:6, paddingHorizontal:6, paddingVertical:4 },
    tileColor:{ flex:1, borderRadius:8, padding:8, alignItems:"center" as const, borderWidth:1 },
    textMuted10px2:{ color:t.muted, fontSize:10, fontWeight:'700' as const, paddingHorizontal:2 },
    textMuted10:{ color:t.muted, fontSize:10 },
    pad12ac6:{ padding:12, alignItems:"center" as const, gap:6 },
  }), [t, layout.compact]);

  const tabs: {id:Tab,label:string}[] = [
    {id:"overview",label:"Overview"},
    {id:"worktree",label:"Worktree"},
    {id:"brief",label:"Brief"},
  ];

  return (
    <View style={S.container}>
      <View style={S.tabBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{flexDirection:"row"}}>
          {tabs.map(ti=>(
            <TouchableOpacity key={ti.id} onPress={()=>setTab(ti.id)} style={[S.tab, {borderBottomColor: tab===ti.id ? t.accent : "transparent"}]}>
              <Text style={[S.tabText, {color: tab===ti.id ? t.accent : t.muted}]}>{ti.label}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      </View>

      <ScrollView style={S.flex1} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>

        {tab==="overview" && <>
          {health && <TouchableOpacity activeOpacity={0.7} onPress={()=>{ const willExpand = !expandedHealth; setExpandedHealth(willExpand); if(!willExpand) setExpandedSystemDetail(false); }} style={S.card}>
            <View style={S.cardHeader}>
              <View style={S.r8}>
                <View style={S.iconCircle}><Icon name="Heart" size={14} color={t.accent} /></View>
                <View style={S.flex1}>
                  <Text style={S.h13}>Health {health.score}/100</Text>
                  <Text style={S.small}><Text style={{color: health.status==="healthy"||health.status==="ok"?t.success:t.warn}}>{health.status}</Text> • {health.components?.length||0} components</Text>
                </View>
              </View>
              <View style={[S.scoreCircle, {borderColor:health.score>=80?t.success:health.score>=50?t.warn:t.error}]}>
                <Text style={{color: health.score>=80?t.success:health.score>=50?t.warn:t.error, fontWeight:"700", fontSize:12}}>{health.score}</Text>
              </View>
            </View>
            {/* Health preview tiles: SPACE VPN • TEMP • HOST VPN */}
            <View style={[S.rg8, {marginTop:8}]}>
              {/* Tile 1: SPACE VPN (namespace split tunnel) — tap for split-tunnel panel */}
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => setVpnPanel(vpnPanel === "space" ? null : "space")}
                style={{flex:1, backgroundColor: vpnStatus?.activeProfile ? t.success+"14" : vpnPanel === "space" ? t.accent+"14" : t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor: vpnStatus?.activeProfile ? t.success+"40" : vpnPanel === "space" ? t.accent+"40" : t.border, opacity: vpnSwitching ? 0.6 : 1}}
              >
                <View style={S.r4}>
                  <Icon name={vpnStatus?.activeProfile ? "Rocket" : "RocketOff"} size={12} color={vpnStatus?.activeProfile ? t.success : vpnPanel === "space" ? t.accent : t.muted} />
                  <Text style={[S.small,{fontWeight:"700", color: vpnStatus?.activeProfile ? t.success : vpnPanel === "space" ? t.accent : t.muted, fontSize:10}]}>SPACE VPN</Text>
                </View>
                <Text style={{color: vpnStatus?.activeProfile ? t.success : t.muted, fontWeight:"700", fontSize:13}} numberOfLines={1}>{vpnStatus?.activeProfile || "OFF"}</Text>
                <Text style={[S.small,{fontSize:10, marginTop:1, color: vpnStatus?.activeProfile ? t.success : t.muted}]} numberOfLines={1}>{vpnStatus?.activeProfile ? (vpnStatus.wgHandshake || "active") : "idle"}</Text>
                <View style={S.progressTrack}>
                  <View style={[S.progressBase, {width:vpnStatus?.activeProfile ? "100%" : "0%", backgroundColor:vpnStatus?.activeProfile ? t.success : vpnPanel === "space" ? t.accent : t.muted}]} />
                </View>
              </TouchableOpacity>
              {/* Tile 2: Temperature */}
              <View style={S.tile}>
                <View style={S.r4}>
                  <Icon name="Thermometer" size={12} color={t.muted} />
                  <Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>TEMP</Text>
                </View>
                <Text style={S.h13}>{gpu?.available && gpu.temperature!=null ? `${gpu.temperature}°C` : "—"}</Text>
                <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{gpu?.available && gpu.temperature!=null ? (gpu.temperature>80 ? "hot" : gpu.temperature>60 ? "warm" : "normal") : "no sensor"}</Text>
                <View style={S.progressTrack}>
                  <View style={{height:3, width: `${gpu?.available && gpu.temperature!=null ? Math.min(100, Math.max(0, (gpu.temperature/100)*100)) : 0}%`, backgroundColor: gpu?.temperature!=null && gpu.temperature>80 ? t.error : gpu?.temperature!=null && gpu.temperature>60 ? t.warn : t.success, borderRadius:2}} />
                </View>
              </View>
              {/* Tile 3: HOST VPN (host-level wg) — tap for host panel */}
              {(()=>{
                const vpn = (sys as any)?.vpn;
                const vpnActive = !!vpn?.active && !!vpn?.interface;
                const vpnIface = vpn?.interface;
                const selected = vpnPanel === "host";
                if (vpnActive) {
                  return (
                    <TouchableOpacity activeOpacity={0.7} onPress={() => setVpnPanel(selected ? null : "host")} style={[S.tileColor, {backgroundColor:t.success+"14", borderColor: selected ? t.accent : t.success+"40", flex:1}]}>
                      <View style={S.r4}>
                        <Icon name="Shield" size={12} color={t.success} />
                        <Text style={[S.small,{fontWeight:"700", color:t.success, fontSize:10}]}>HOST VPN</Text>
                      </View>
                      <Text style={S.textSuccess13} numberOfLines={1}>{vpnIface}</Text>
                      <Text style={[S.small,{fontSize:10, marginTop:1, color: selected ? t.accent : t.success}]} numberOfLines={1}>active</Text>
                      <View style={S.progressTrack}>
                        <View style={[S.progressBase, {width:"100%", backgroundColor:t.success}]} />
                      </View>
                    </TouchableOpacity>
                  );
                }
                return (
                  <TouchableOpacity activeOpacity={0.7} onPress={() => setVpnPanel(selected ? null : "host")} style={[S.tileColor, {backgroundColor: selected ? t.accent+"14" : t.bg, borderColor: selected ? t.accent+"40" : t.border, opacity:0.75, flex:1}]}>
                    <View style={S.r4}>
                      <Icon name="ShieldOff" size={12} color={selected ? t.accent : t.muted} />
                      <Text style={[S.small,{fontWeight:"700", color: selected ? t.accent : t.muted, fontSize:10}]}>HOST VPN</Text>
                    </View>
                    <Text style={S.textMuted13} numberOfLines={1}>OFF</Text>
                    <Text style={[S.small,{fontSize:10, marginTop:1, color: selected ? t.accent : t.muted}]} numberOfLines={1}>{vpnIface ? vpnIface : "direct"}</Text>
                    <View style={S.progressTrack}>
                      <View style={[S.progressBase, {width:"0%", backgroundColor: selected ? t.accent : t.muted}]} />
                    </View>
                  </TouchableOpacity>
                );
              })()}
            </View>
            {/* VPN panel — content depends on tapped tile: SPACE VPN → split tunnel, HOST VPN → host */}
            {vpnStatus && vpnPanel && <View style={{backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor: vpnStatus.activeProfile ? t.success+"60" : t.accent+"40", marginTop:8}}>
              {vpnPanel === "space" ? (
              <View style={[S.rsb, {marginBottom:8}]}>
                <View style={S.r8}>
                  <View style={[S.iconCircle28, {backgroundColor:vpnStatus.activeProfile ? t.success+"22" : t.accent+"22"}]}>
                    <Icon name={vpnStatus.activeProfile ? "ShieldCheck" : "ShieldQuestion"} size={14} color={vpnStatus.activeProfile ? t.success : t.accent} />
                  </View>
                  <View style={S.flex1}>
                    <Text style={S.h13}>Split Tunnel — Hermes</Text>
                    <Text style={S.small} numberOfLines={1}>{vpnStatus.activeProfile ? `Active: ${vpnStatus.activeProfile}` : "No profile active"} • host: direct • namespace: {vpnStatus.activeProfile ? "VPN" : "—"}</Text>
                  </View>
                </View>
                <View style={[S.scoreCircle, {borderColor:vpnStatus.activeProfile? t.success: t.warn}]}>
                  <Text style={{color: vpnStatus.activeProfile? t.success: t.warn, fontWeight:"700", fontSize:10}}>{vpnStatus.activeProfile ? "ON" : "OFF"}</Text>
                </View>
              </View>
              ) : (
              <View style={[S.rsb, {marginBottom:8}]}>
                <View style={S.r8}>
                  <View style={[S.iconCircle28, {backgroundColor: (sys as any)?.vpn?.active ? t.success+"22" : t.accent+"22"}]}>
                    <Icon name={(sys as any)?.vpn?.active ? "Shield" : "ShieldOff"} size={14} color={(sys as any)?.vpn?.active ? t.success : t.accent} />
                  </View>
                  <View style={S.flex1}>
                    <Text style={S.h13}>Host VPN</Text>
                    <Text style={S.small} numberOfLines={1}>{(sys as any)?.vpn?.interface ? `Active: ${(sys as any).vpn.interface}` : "No host tunnel"} • switch via wg-quick CLI</Text>
                  </View>
                </View>
                <View style={[S.scoreCircle, {borderColor:(sys as any)?.vpn?.active ? t.success: t.warn}]}>
                  <Text style={{color: (sys as any)?.vpn?.active ? t.success: t.warn, fontWeight:"700", fontSize:10}}>{(sys as any)?.vpn?.active ? "ON" : "OFF"}</Text>
                </View>
              </View>
              )}
              {vpnPanel === "space" && (<>
              {/* Profile switcher buttons */}
              <View style={S.sepWrap}>
                {vpnStatus.availableProfiles.map((p:string) => (
                  <TouchableOpacity
                    key={p}
                    onPress={() => handleVpnSwitch(p)}
                    disabled={vpnSwitching}
                    style={[S.chip, {
                      backgroundColor: vpnStatus.activeProfile === p ? t.success : t.bg,
                      borderColor: vpnStatus.activeProfile === p ? t.success : t.border,
                      opacity: vpnSwitching ? 0.5 : 1,
                    }]}
                  >
                    <Text style={[vpnStatus.activeProfile === p ? S.textWhite600 : S.textMuted600]}>{p}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  onPress={() => handleVpnSwitch("off")}
                  disabled={vpnSwitching || !vpnStatus.activeProfile}
                  style={[S.chip, {
                    backgroundColor: !vpnStatus.activeProfile ? t.muted : t.error+"22",
                    borderColor: !vpnStatus.activeProfile ? t.muted : t.error,
                    opacity: vpnSwitching || !vpnStatus.activeProfile ? 0.5 : 1,
                  }]}
                >
                  <Text style={{color: !vpnStatus.activeProfile ? t.bg : t.error, fontSize:11, fontWeight:"600"}}>OFF</Text>
                </TouchableOpacity>
              </View>
              {/* Status details */}
              <View style={S.s2panel}>
                {vpnStatus.hostIp ? <Text style={S.mono}>host: {vpnStatus.hostIp} • {vpnStatus.hostDefault?.slice(0,50) || "—"}</Text> : null}
                {vpnStatus.nsIp ? <Text style={S.mono}>ns: {vpnStatus.nsIp} • {vpnStatus.nsDefault?.slice(0,50) || "—"}</Text> : null}
                {vpnStatus.wgHandshake ? <Text style={S.mono}>handshake: {vpnStatus.wgHandshake}</Text> : null}
                {vpnStatus.wgTransfer ? <Text style={S.mono}>transfer: rx {(vpnStatus.wgTransfer.rx/1024).toFixed(1)} KB • tx {(vpnStatus.wgTransfer.tx/1024).toFixed(1)} KB</Text> : null}
                {!vpnStatus.activeProfile && <Text style={S.small}>No profile active</Text>}
              </View>
              </>)}
              {vpnPanel === "host" && (
              <View style={S.s2panel}>
                {((sys as any)?.vpn?.interfaces || []).length ? <Text style={S.mono}>interfaces: {((sys as any).vpn.interfaces || []).join(", ")}</Text> : <Text style={S.small}>No wireguard interfaces on host — traffic is direct</Text>}
                <Text style={S.small}>Read-only — wg-quick CLI</Text>
              </View>
              )}
              {/* VPN timeline — session history per scope */}
              <View style={{ marginTop: 10 }}>
                <View style={[S.rsb, { marginBottom: 2 }]}>
                  <Text style={[S.small, { fontWeight: "700" }]}>Timeline</Text>
                  <View style={S.r4}>
                    {[24, 40].map(h => (
                      <TouchableOpacity key={h} onPress={() => setVpnHistHours(h as 24 | 40)} style={[S.chip, { backgroundColor: vpnHistHours === h ? t.accent : t.bg, borderColor: vpnHistHours === h ? t.accent : t.border, paddingVertical: 2, paddingHorizontal: 8, marginLeft: 4 }]}>
                        <Text style={{ fontSize: 10, fontWeight: "600", color: vpnHistHours === h ? t.bg : t.muted }}>{h}h</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
                {vpnPanel === "space" ? (
                  <VpnTimelineSection title="Recent switches" segments={vpnHistory?.namespace} maxItems={10} t={t} S={S} />
                ) : (
                  <VpnTimelineSection title="Recent switches" segments={vpnHistory?.host} maxItems={10} t={t} S={S} />
                )}
                {vpnHistory?.truncated ? <Text style={S.small}>History truncated — logs cover less than {vpnHistHours}h</Text> : null}
              </View>
            </View>}
            <View style={S.mt4}><Text style={S.small} numberOfLines={1}>{health.status} • {health.components.length} components</Text></View>
            {expandedHealth ? (
              <View style={S.mt8}>
                {health.components?.filter((c:any)=>c.name==="Disk").length ? health.components.filter((c:any)=>c.name==="Disk").map((c:any)=>(
                  <View key={c.name} style={[S.rsb, {backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border, marginBottom:6}]}>
                    <View style={S.flexMR8}>
                      <Text style={S.textSemi13}>{c.name}</Text>
                      <Text style={S.small} numberOfLines={1}>{c.status} • {Math.round(c.score)}/100{c.details? ` • ${c.details.slice(0,60)}`:""}</Text>
                    </View>
                    <View style={[S.badge,{backgroundColor: c.status==="ok"? t.success: c.status==="degraded"? t.warn:t.error}]}><Text style={S.badgeT}>{c.status.toUpperCase()}</Text></View>
                  </View>
                )) : <Text style={S.small}>No components</Text>}
                {gpu ? (
                  <View style={[S.panel, {marginTop:8}]}>
                    <Text style={[S.small,{fontWeight:"600", marginBottom:4}]}>GPU Detail</Text>
                    {gpu.available ? (
                      <>
                        <Text style={S.mono}>gpu: {gpu.name} • driver {gpu.driver} • {gpu.utilization!=null? `${gpu.utilization}% util`:""} • {gpu.temperature!=null? `${gpu.temperature}°C`:""}</Text>
                        {gpu.vram ? <Text style={S.mono}>vram: {(gpu.vram.used/1024).toFixed(1)}/{(gpu.vram.total/1024).toFixed(1)} GB used • {(gpu.vram.free/1024).toFixed(1)} GB free • {gpu.vram.total? Math.round((gpu.vram.used/gpu.vram.total)*100):0}%</Text> : null}
                      </>
                    ) : <Text style={S.mono}>No NVIDIA GPU detected (nvidia-smi unavailable)</Text>}
                    {ollama ? <Text style={S.mono}>ollama: {ollama.status} • {ollama.models?.length||0} models{ollama.vramUsed? ` • ${ollama.vramUsed} VRAM`:""}</Text> : null}
                    {sys ? <Text style={S.mono}>disk: {(sys.disk.used/1024/1024/1024).toFixed(0)}/{(sys.disk.total/1024/1024/1024).toFixed(0)} GB • {sys.disk.usage.toFixed(1)}% • mem {(sys.memory.used/1024/1024/1024).toFixed(1)}/{(sys.memory.total/1024/1024/1024).toFixed(1)} GB</Text> : null}
                  </View>
                ) : <View style={S.mt8}><Text style={S.small}>GPU loading…</Text></View>}
              </View>
            ) : null}
          </TouchableOpacity>}
          {expandedHealth && sys && <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedSystemDetail(v=>!v)} style={S.card}>
            <View style={S.cardHeader}>
              <View style={S.r8}>
                <View style={S.iconCircle}><Icon name="Cpu" size={14} color={t.accent} /></View>
                <View style={S.flex1}>
                  <Text style={S.h13}>System</Text>
                  <Text style={S.small} numberOfLines={1}>{sys.hostname} • {sys.platform} • up {(sys.uptime/3600).toFixed(1)}h</Text>
                </View>
              </View>
              <View style={[S.scoreCircle, {borderColor:sys.cpu.usage>80||sys.memory.usage>80||sys.disk.usage>90? t.warn: t.success}]}>
                <Text style={{color: sys.cpu.usage>80||sys.memory.usage>80||sys.disk.usage>90? t.warn: t.success, fontWeight:"700", fontSize:10}}>{Math.max(sys.cpu.usage,sys.memory.usage).toFixed(0)}%</Text>
              </View>
            </View>
            <View style={S.rg8}>
              {/* CPU tile */}
              <View style={S.tile}>
                <View style={S.r4}><Icon name="Cpu" size={12} color={t.muted} /><Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>CPU</Text></View>
                <Text style={S.h13}>{sys.cpu.usage.toFixed(1)}%</Text>
                <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{sys.cpu.cores}c • {sys.loadavg?.[0]?.toFixed(2) ?? "—"} load</Text>
                <View style={S.progressTrack}>
                  <View style={{height:3, width: `${Math.min(100, sys.cpu.usage)}%`, backgroundColor: sys.cpu.usage>80? t.error : sys.cpu.usage>60? t.warn : t.success, borderRadius:2}} />
                </View>
              </View>
              {/* Memory tile */}
              <View style={S.tile}>
                <View style={S.r4}><Icon name="MemoryStick" size={12} color={t.muted} /><Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>MEMORY</Text></View>
                <Text style={S.h13}>{sys.memory.usage.toFixed(1)}%</Text>
                <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{(sys.memory.used/1024/1024/1024).toFixed(1)}/{(sys.memory.total/1024/1024/1024).toFixed(1)} GB</Text>
                <View style={S.progressTrack}>
                  <View style={{height:3, width: `${Math.min(100, sys.memory.usage)}%`, backgroundColor: sys.memory.usage>80? t.error : sys.memory.usage>60? t.warn : t.success, borderRadius:2}} />
                </View>
              </View>
              {/* VRAM-Disk tile (was Disk) — shows VRAM when GPU available else disk */}
              {(()=>{
                const vram = gpu?.available && gpu.vram ? Math.round((gpu.vram.used / gpu.vram.total) * 100) : null;
                if (vram!=null) {
                  const barColor = vram>80? t.error : vram>60? t.warn : t.success;
                  return (
                    <View style={S.tile}>
                      <View style={S.r4}><Icon name="Database" size={12} color={t.muted} /><Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>VRAM-Disk</Text></View>
                      <Text style={S.h13}>{vram}%</Text>
                      <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{gpu.vram ? `${(gpu.vram.used/1024).toFixed(1)}/${(gpu.vram.total/1024).toFixed(1)} GB` : "—"}</Text>
                      <View style={S.progressTrack}><View style={{height:3, width: `${Math.min(100, vram)}%`, backgroundColor: barColor, borderRadius:2}} /></View>
                    </View>
                  );
                }
                const d = sys.disk.usage;
                const barColor = d>90? t.error : d>80? t.warn : t.success;
                return (
                  <View style={S.tile}>
                    <View style={S.r4}><Icon name="HardDrive" size={12} color={t.muted} /><Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>VRAM-Disk</Text></View>
                    <Text style={S.h13}>{d.toFixed(0)}%</Text>
                    <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{sys?.disk ? `${(sys.disk.used/1024/1024/1024).toFixed(0)}/${(sys.disk.total/1024/1024/1024).toFixed(0)} GB` : "—"}</Text>
                    <View style={S.progressTrack}><View style={[S.progressBase, {width:`${d}%`, backgroundColor:barColor}]} /></View>
                  </View>
                );
              })()}
            </View>
            {expandedSystemDetail ? (
              <View style={[S.panel, {marginTop:8}]}>
                <Text style={S.mono}>host: {sys.hostname} • {sys.platform}{sys.arch? ` • ${sys.arch}`:""} • up {(sys.uptime/3600).toFixed(1)}h ({(sys.uptime/86400).toFixed(1)}d)</Text>
                {sys.loadavg?.length ? <Text style={S.mono}>load: {sys.loadavg.map((v:any)=> Number(v).toFixed(2)).join("  ")}</Text> : null}
                <Text style={S.mono}>mem: {(sys.memory.used/1024/1024/1024).toFixed(1)}/{(sys.memory.total/1024/1024/1024).toFixed(1)} GB • {sys.memory.usage.toFixed(1)}% • free {(sys.memory.free/1024/1024/1024).toFixed(1)} GB</Text>
                <Text style={S.mono}>disk: {(sys.disk.used/1024/1024/1024).toFixed(0)}/{(sys.disk.total/1024/1024/1024).toFixed(0)} GB • {sys.disk.usage.toFixed(1)}% • free {(sys.disk.free/1024/1024/1024).toFixed(0)} GB</Text>
                <Text style={S.mono}>cpu: {sys.cpu.cores} cores • {sys.cpu.usage.toFixed(1)}%</Text>
              </View>
            ) : (
              <View style={S.mt8}><Text style={S.small} numberOfLines={1}>{sys.hostname} • {sys.platform} • {(sys.memory.used/1024/1024/1024).toFixed(1)}/{(sys.memory.total/1024/1024/1024).toFixed(1)} GB mem • {(sys.disk.used/1024/1024/1024).toFixed(0)}/{(sys.disk.total/1024/1024/1024).toFixed(0)} GB disk</Text></View>
            )}
          </TouchableOpacity>}
          {comfy ? (
            <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedComfy(v=>!v)} style={S.card}>
              <View style={S.cardHeader}>
                <View style={S.r8}>
                  <View style={S.iconCircle}>
                    <Icon name="Image" size={14} color={t.accent} />
                  </View>
                  <View style={S.flex1}>
                    <Text style={S.h13}>ComfyUI Usage</Text>
                    <Text style={S.small} numberOfLines={1}>{comfy.status==="running" ? "running on :8188" : comfy.status==="stopped" ? "stopped — files on disk" : "unavailable"} • {comfy.totalRuns} total</Text>
                  </View>
                </View>
                <View style={[S.scoreCircle, {borderColor:comfy.status==="running"? t.success: t.warn}]}>
                  <Text style={{color: comfy.status==="running"? t.success: t.warn, fontWeight:"700", fontSize:10}}>{comfy.status==="running"?"ON":"OFF"}</Text>
                </View>
              </View>
              <View style={S.rg8}>
                <View style={S.tile}>
                  <Text style={S.h14}>{comfy.dailyRuns}</Text>
                  <Text style={S.small}>today</Text>
                </View>
                <View style={S.tile}>
                  <Text style={S.h14}>{comfy.queueRemaining}</Text>
                  <Text style={S.small}>queue</Text>
                </View>
                <View style={{flex:1, backgroundColor: comfy.status==="running"? t.success+"22": t.warn+"14", borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor: comfy.status==="running"? t.success+"44": t.border}}>
                  <Text style={{color: comfy.status==="running"? t.success: t.warn, fontWeight:"700", fontSize:12}}>{comfy.status.toUpperCase()}</Text>
                  <Text style={S.small}>{comfy.lastRunAt ? new Date(comfy.lastRunAt).toLocaleDateString() : "no runs"}</Text>
                </View>
              </View>
              {expandedComfy ? (
                <View style={[S.panel, {marginTop:8}]}>
                  <Text style={S.mono}>status: {comfy.status} • {comfy.totalRuns} total • {comfy.dailyRuns} today • queue {comfy.queueRemaining}</Text>
                  <Text style={S.mono}>last: {comfy.lastRunAt ? new Date(comfy.lastRunAt).toLocaleString() : "no runs"}</Text>
                  {comfy.recentOutputs?.length ? (
                    <View style={S.mt6}>
                      <Text style={[S.small,{fontWeight:"600", marginBottom:4}]}>Recent outputs ({comfy.recentOutputs.length})</Text>
                      {comfy.recentOutputs.slice(0,5).map((o:any,i:number)=>(
                        <View key={i} style={S.rsbpv2}>
                          <Text style={[S.small,{flex:1}]} numberOfLines={1}>{o.name}</Text>
                          <Text style={S.mono}>{o.modified? new Date(o.modified).toLocaleDateString():""}</Text>
                        </View>
                      ))}
                    </View>
                  ) : <Text style={[S.small,{marginTop:6}]}>No recent outputs</Text>}
                </View>
              ) : (
                comfy.recentOutputs?.length ? (
                  <View style={S.mt8}><Text style={S.small} numberOfLines={1}>{comfy.recentOutputs.slice(0,2).map((o:any)=>o.name).join(" • ")}</Text></View>
                ) : (
                  <View style={S.mt8}><Text style={S.small}>No recent outputs yet</Text></View>
                )
              )}
            </TouchableOpacity>
          ) : (
            <View style={S.card}>
              <View style={[S.rsb, {backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border}]}>
                <View style={S.r8}>
                  <View style={S.iconCircle}><Icon name="Image" size={14} color={t.accent} /></View>
                  <View style={S.flex1}><Text style={S.h13}>ComfyUI Usage</Text><Text style={S.small}>Loading…</Text></View>
                </View>
                <View style={[S.scoreCircle, {borderColor:t.border}]}><Text style={S.textMuted10}>…</Text></View>
              </View>
              <View style={S.mt8}><Text style={S.small}>Loading preview…</Text></View>
            </View>
          )}
          {cc && <TouchableOpacity activeOpacity={0.7} onPress={()=>setShowBottomBanners(v=>!v)} style={[S.card, {borderWidth:1, borderColor: showBottomBanners? t.accent: "transparent", backgroundColor: showBottomBanners? t.surface2: t.surface}]}>
            <View style={[S.rsb, {backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor: showBottomBanners? t.accent+"60": t.border, marginBottom:8}]}>
              <View style={S.r8}>
                <View style={S.iconCircle}><Icon name="Layers" size={14} color={t.accent} /></View>
                <View style={S.flex1}>
                  <Text style={S.h13}>Control Center Snapshot</Text>
                  <Text style={S.small} numberOfLines={1}>{cc.hierarchy.coordinators} coordinators • {cc.hierarchy.workspaces} workspaces • {cc.schedules.active}/{cc.schedules.total} schedules</Text>
                </View>
              </View>
              <View style={[S.scoreCircle, {borderColor:t.accent}]}>
                <Text style={S.textAccent10}>{cc.hierarchy.coordinators}</Text>
              </View>
            </View>
            <View style={S.rg8}>
              <View style={S.tile}>
                <Text style={S.h14}>{cc.hierarchy.workspaces}</Text>
                <Text style={S.small}>workspaces</Text>
              </View>
              <View style={S.tile}>
                <Text style={S.h14}>{cc.schedules.active}/{cc.schedules.total}</Text>
                <Text style={S.small}>schedules</Text>
              </View>
              <View style={S.tile}>
                <Text style={S.h14}>{cc.agents.running}/{cc.agents.total}</Text>
                <Text style={S.small}>agents</Text>
              </View>
            </View>
            <View style={S.mt8}>
              <Text style={S.small} numberOfLines={1}>{cc.hierarchy.quality} • {cc.protocols.length} protocols • {cc.hierarchy.coordinators} coordinators • preview</Text>
            </View>
           </TouchableOpacity>}
            {/* Bottom banners — hidden until Control Center Snapshot (lazy data) — same transition as Health */}
            {showBottomBanners ? (<View style={S.mt8}><>
            <View style={S.card}>
              {/* Protocols — same tab as Services */}
              {(()=>{
                const fallbackProtocols = [
                  { name:'Routing Protocol · 7 Rules', path:'_references/PROTOCOLS.md §1 + agents/hierarchy.yaml:routing_rules', description:'User→Global Main→CEO→Coordinator→Specialist→Quality→User.' },
                  { name:'4-Tier Hierarchy', path:'agents/hierarchy.yaml (SSOT v2)', description:'Global→Executive→Specialist→Existing.' },
                  { name:'L0-L4 Context Layers', path:'CONTEXT.md + AGENTS.md L1', description:'L0 runtime → L1 routing → L2 project → L3 stable → L4 ephemeral.' },
                  { name:'Coordinator Registry · 9 Entries', path:'_references/coordinator-registry.json v2', description:'9 coordinators; paseo ls discovery.' },
                  { name:'Delegation Routes · 6 Intents', path:'agents/hierarchy.yaml:delegation', description:'6 intents: Engineering, Research, Build, Review, Triage, Security.' },
                  { name:'Quality Gates G0-G7', path:'GATES.md (8 gates)', description:'G0-G7 gates, BLOCKER except G3 WARN.' },
                  { name:'Dual-Verifier G6 Consensus', path:'GATES.md G6 + AGENTS.md Answer-Quality', description:'Dual muse-spark + nemotron-3.5 consensus.' },
                  { name:'Aislop Gate G7 ≥8.0', path:'GATES.md G7 · aislop 0.12.0', description:'Aislop score ≥8.0.' },
                  { name:'Schedules · 17 Cron Jobs', path:'paseo schedule ls (live 17)', description:'17 cron jobs (UTC/NY mix).' },
                  { name:'Heartbeats · None Active', path:'paseo heartbeat (daemon state)', description:'No active heartbeats.' },
                  { name:'Workspace Scripts · 3 Categories', path:'paseo script ls vs infra/*.sh vs scripts/*', description:'3 categories: Paseo, Infra, Repo.' },
                  { name:'Operational · Daemon & Ports', path:'_references/PROTOCOLS.md §6', description:'Daemon via ps + ports 9000, 8888, 11434, 8322, 8787.' },
                  { name:'Memory Persistence G3', path:'GATES.md G3 + memory_recall', description:'Hot decision-log + cold wiki.' },
                  { name:'Worktree Isolation G1', path:'GATES.md G1 · git worktree list', description:'6 worktrees + branches.' },
                ];
                const protocols = cc?.protocols?.length ? cc.protocols : fallbackProtocols;
                const categories: Record<string,string> = {
                  'Routing Protocol · 7 Rules':'Routing', '4-Tier Hierarchy':'Routing', 'Coordinator Registry · 9 Entries':'Routing', 'Delegation Routes · 6 Intents':'Routing',
                  'L0-L4 Context Layers':'Context', 'Memory Persistence G3':'Context',
                  'Quality Gates G0-G7':'Quality', 'Dual-Verifier G6 Consensus':'Quality', 'Aislop Gate G7 ≥8.0':'Quality', 'Worktree Isolation G1':'Quality',
                  'Schedules · 17 Cron Jobs':'Automation', 'Heartbeats · None Active':'Automation', 'Workspace Scripts · 3 Categories':'Automation', 'Operational · Daemon & Ports':'Automation',
                };
                const iconFor = (n:string)=>{
                  if(n.includes('Routing')) return 'GitBranch';
                  if(n.includes('4-Tier')) return 'Layers';
                  if(n.includes('L0-L4')) return 'Stack';
                  if(n.includes('Coordinator')) return 'Network';
                  if(n.includes('Delegation')) return 'Route';
                  if(n.includes('Quality Gates')) return 'Shield';
                  if(n.includes('Dual-Verifier')) return 'CheckCheck';
                  if(n.includes('Aislop')) return 'Gauge';
                  if(n.includes('Schedules')) return 'Clock';
                  if(n.includes('Heartbeats')) return 'Heart';
                  if(n.includes('Workspace Scripts')) return 'Terminal';
                  if(n.includes('Operational')) return 'Activity';
                  if(n.includes('Memory')) return 'Database';
                  if(n.includes('Worktree')) return 'GitBranch';
                  return 'Shield';
                };
                const ProtocolGraph = ({name}:{name:string})=>{
                  const accentBox = { backgroundColor:t.surface2, borderWidth:1, borderColor:t.border, borderRadius:6, paddingHorizontal:6, paddingVertical:5, minWidth:42, alignItems:'center' as const };
                  const arrow = <Text style={S.textMuted10px2}>→</Text>;
                  const downArrow = <Text style={[S.textMuted10, {textAlign:'center' as const}]}>↓</Text>;
                  if(name.includes('Routing')){
                    const nodes = ['User','Global Main','CEO','Coordinator','Specialist','Quality','User'];
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Flow</Text>
                        <View style={S.wrapAlign}>
                          {nodes.map((n,i)=>(
                            <View key={i} style={S.flexRowCenter}>
                              <View style={[accentBox, i===0||i===nodes.length-1?{borderColor:t.accent, backgroundColor:t.accent+'18'}: i===2?{borderColor:t.accent}:{}]}><Text style={{color: i===0||i===nodes.length-1? t.accent:t.text, fontSize:10, fontWeight:'700' as const}}>{n}</Text></View>
                              {i<nodes.length-1? arrow:null}
                            </View>
                          ))}
                        </View>
                        <Text style={[S.mono,{marginTop:6}]}>7 rules: Global Main→Identify→Inform CEO→CEO dispatches→Coordinator worktree→Quality gate→Never direct</Text>
                      </View>
                    );
                  }
                  if(name.includes('4-Tier')){
                    const tiers = [
                      {label:'Global', members:'Global Main · Security · CTO · Librarian', color:t.accent},
                      {label:'Executive', members:'CEO (dispatch)', color:t.warn},
                      {label:'Specialist', members:'Coordinator · Hermes · Research · Ideas · Technical · Quality', color:t.success},
                      {label:'Existing', members:'Legacy tasks', color:t.muted},
                    ];
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>4 Tiers</Text>
                        <View style={S.gap4}>
                          {tiers.map((tier,i)=>(
                            <View key={i}>
                              <View style={S.rgc6}>
                                <View style={[S.dotBase, {backgroundColor:tier.color}]} />
                                <Text style={S.textBold11}>{tier.label}</Text>
                                <Text style={[S.small,{flex:1}]} numberOfLines={1}>{tier.members}</Text>
                              </View>
                              {i<tiers.length-1? <View style={{marginLeft:3, paddingVertical:1}}>{downArrow}</View>:null}
                            </View>
                          ))}
                        </View>
                      </View>
                    );
                  }
                  if(name.includes('L0-L4')){
                    const layers = [
                      {id:'L0', file:'AGENTS.md', role:'Runtime / verifier'},
                      {id:'L1', file:'CONTEXT.md', role:'Routing table'},
                      {id:'L2', file:'*/CONTEXT.md', role:'Per-project'},
                      {id:'L3', file:'_references/', role:'Conventions'},
                      {id:'L4', file:'_working/', role:'Ephemeral (gitignored)'},
                    ];
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Layers L0 → L4</Text>
                        <View style={S.wrapAlign}>
                          {layers.map((l,i)=>(
                            <View key={l.id} style={S.flexRowCenter}>
                              <View style={[accentBox, {minWidth:68}]}><Text style={S.tBold10}>{l.id}</Text><Text style={S.textMuted9}>{l.file}</Text></View>
                              {i<layers.length-1? arrow:null}
                            </View>
                          ))}
                        </View>
                        <Text style={[S.small,{marginTop:6}]}>L0 runtime → L1 routing → L2 contracts → L3 stable → L4 ephemeral. Do not conflate tiers (org chart) with layers (context scoping).</Text>
                      </View>
                    );
                  }
                  if(name.includes('Quality Gates') || name.includes('Aislop') || name.includes('Dual-Verifier') || name.includes('Worktree')){
                    const gates = [
                      {id:'G0', name:'Clean-Main', level:'BLOCKER'},
                      {id:'G1', name:'Worktree', level:'BLOCKER'},
                      {id:'G2', name:'Routing', level:'BLOCKER'},
                      {id:'G3', name:'Memory', level:'WARN'},
                      {id:'G4', name:'Home', level:'BLOCKER'},
                      {id:'G5', name:'Flock', level:'BLOCKER'},
                      {id:'G6', name:'Verifier', level:'BLOCKER'},
                      {id:'G7', name:'Aislop ≥8.0', level:'BLOCKER'},
                    ];
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Gates G0 — G7</Text>
                        <View style={S.wrap4}>
                          {gates.map(g=>(
                            <View key={g.id} style={[S.chipBase, {backgroundColor: g.level==='BLOCKER'? t.error+'18': t.warn+'16', borderColor: g.level==='BLOCKER'? t.error+'40': t.warn+'40', minWidth:72}]}>
                              <Text style={{color: g.level==='BLOCKER'? t.error:t.warn, fontSize:10, fontWeight:'800' as const}}>{g.id} · {g.level}</Text>
                              <Text style={S.text10}>{g.name}</Text>
                            </View>
                          ))}
                        </View>
                        <Text style={[S.mono,{marginTop:6}]}>G6 dual muse-spark + nemotron-3.5 consensus · G7 aislop scan ≥8.0 · G1 6 worktrees +4 branches</Text>
                      </View>
                    );
                  }
                  if(name.includes('Coordinator')){
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>9 Coordinators</Text>
                        <View style={S.wrap4}>
                          {['global','security','home','data','cute-pony','engineering','research','ops','content'].map(c=>(
                            <View key={c} style={S.chip2}><Text style={S.textSemi10}>{c}</Text></View>
                          ))}
                        </View>
                        <Text style={[S.mono,{marginTop:6}]}>CEO→Coordinator (dept) →Specialist pooled · Discovery: paseo ls -g --label role=coordinator --json</Text>
                      </View>
                    );
                  }
                  if(name.includes('Schedules')){
                    const cats = [
                      {label:'02:00', name:'security-review'},
                      {label:'06:30 NY', name:'tech-briefing'},
                      {label:'07:00 Sun', name:'deep-research'},
                      {label:'08:00 Mon', name:'weekly-report'},
                      {label:'08:00 NY', name:'morning-digest'},
                      {label:'*/5m', name:'free-limit'},
                    ];
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>17 Schedules · 3×NY else UTC</Text>
                        <View style={S.wrap4}>
                          {cats.map(c=>(
                            <View key={c.name} style={[S.chipBase, {backgroundColor:t.surface2, borderColor:t.border}]}>
                              <Text style={S.textAccent10b}>{c.label}</Text>
                              <Text style={S.textMuted9}>{c.name}</Text>
                            </View>
                          ))}
                          <View style={[S.chipBase, {backgroundColor:t.accent+'18', borderColor:t.accent+'40', justifyContent:'center'}]}><Text style={S.textAccent10b}>+11 more</Text></View>
                        </View>
                      </View>
                    );
                  }
                  if(name.includes('Workspace Scripts')){
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>3 Script Categories</Text>
                        <View style={S.gap4}>
                          <View style={S.rgc6}><View style={[S.dotBase, {backgroundColor:t.muted}]} /><Text style={{color:t.text, fontSize:11, fontWeight:'600' as const}}>Paseo []</Text><Text style={S.small}>daemon-supervised (none for ops)</Text></View>
                          <View style={S.rgc6}><View style={[S.dotBase, {backgroundColor:t.accent}]} /><Text style={{color:t.text, fontSize:11, fontWeight:'600' as const}}>Infra 6 .sh</Text><Text style={S.small}>docker/ollama/headroom</Text></View>
                          <View style={S.rgc6}><View style={[S.dotBase, {backgroundColor:t.success}]} /><Text style={{color:t.text, fontSize:11, fontWeight:'600' as const}}>Repo 13 files</Text><Text style={S.small}>scripts/* + .opencode/scripts</Text></View>
                        </View>
                      </View>
                    );
                  }
                  if(name.includes('Operational')){
                    const ports = [
                      {port:'9000', name:'Mesh'},
                      {port:'8888', name:'SearxNG'},
                      {port:'11434', name:'Ollama'},
                      {port:'8322', name:'OpenViking'},
                      {port:'8787', name:'Headroom*'},
                    ];
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Ports · systemctl ≠ down</Text>
                        <View style={S.wrap4}>
                          {ports.map(p=>(
                            <View key={p.port} style={[S.chipBase, {backgroundColor:t.surface2, borderColor:t.border, minWidth:62, alignItems:'center'}]}>
                              <Text style={S.tBold10}>:{p.port}</Text>
                              <Text style={S.textMuted9}>{p.name}</Text>
                            </View>
                          ))}
                        </View>
                        <Text style={[S.mono,{marginTop:6}]}>Prove alive: ps (terminal-worker + plugin-process) + paseo schedule ls 17 · 8787 on-demand only</Text>
                      </View>
                    );
                  }
                  if(name.includes('Delegation')){
                    const intents = ['Engineering dual', 'Research X', 'Build feature', 'Review PR', 'Triage', 'Security'];
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>6 Delegation Intents</Text>
                        <View style={S.wrap4}>
                          {intents.map(c=>(
                            <View key={c} style={S.chip2}><Text style={S.text10}>{c}</Text></View>
                          ))}
                        </View>
                        <View style={[S.rgc2, {marginTop:6}]}>
                          <View style={[accentBox,{minWidth:52}]}><Text style={S.tBold10}>Intent</Text></View>
                          {arrow}
                          <View style={[accentBox,{borderColor:t.accent}]}><Text style={S.textAccent10b}>Coordinator</Text></View>
                          {arrow}
                          <View style={[accentBox]}><Text style={S.tBold10}>Specialist</Text></View>
                        </View>
                      </View>
                    );
                  }
                  if(name.includes('Memory')){
                    return (
                      <View style={[S.panel8, {marginTop:8}]}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Memory Hot + Cold</Text>
                        <View style={S.rgc2}>
                          <View style={[accentBox,{backgroundColor:t.warn+'18', borderColor:t.warn+'40', flex:1}]}><Text style={{color:t.warn, fontSize:10, fontWeight:'700' as const}}>Hot</Text><Text style={S.textMuted9}>decision-log.json</Text></View>
                          {arrow}
                          <View style={[accentBox,{flex:1}]}><Text style={S.tBold10}>memory_recall</Text><Text style={S.textMuted9}>query + limit 5</Text></View>
                          {arrow}
                          <View style={[accentBox,{flex:1}]}><Text style={S.tBold10}>Cold</Text><Text style={S.textMuted9}>wiki/synthesis</Text></View>
                        </View>
                      </View>
                    );
                  }
                  return (
                    <View style={[S.panel8, {marginTop:8}]}>
                      <Text style={S.mono}>Graph for {name}</Text>
                    </View>
                  );
                };
                // Group by category for display
                const grouped = protocols.reduce((acc:any,p:any)=>{
                  const cat = categories[p.name] || 'Other';
                  if(!acc[cat]) acc[cat]=[];
                  acc[cat].push(p);
                  return acc;
                },{} as Record<string,any[]>);
                const order = ['Routing','Context','Quality','Automation'];
                return (
                  <View style={[S.mt12, S.sectionSep10]}>
                    <TouchableOpacity activeOpacity={0.7} onPress={()=>setShowProtocols(v=>!v)} style={[S.rsb, {backgroundColor: showProtocols? t.surface2:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border}]}>
                      <View style={S.r8}>
                        <View style={S.iconCircle}><Icon name="Shield" size={14} color={t.accent} /></View>
                        <View style={S.flex1}>
                          <Text style={S.h13}>Protocols ({protocols.length})</Text>
                        </View>
                      </View>
                    </TouchableOpacity>
                    {showProtocols && (
                      <View style={S.mt8}>
                        {order.filter(cat=>grouped[cat]).map(cat=>(
                          <View key={cat} style={S.mb6}>
                            <Text style={[S.small,{fontWeight:"700", color:t.accent, marginBottom:4, marginLeft:2}]}>{cat} · {grouped[cat].length}</Text>
                            {grouped[cat].map((p:any)=>{
                              const isExpanded = expandedProtocol===p.name;
                              return (
                                <TouchableOpacity key={p.name} activeOpacity={0.7} onPress={()=> setExpandedProtocol(isExpanded? null : p.name)} style={[S.card,{margin:0, marginBottom:8, padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: isExpanded? t.accent: t.border}]}>
                                  <View style={S.rsb12}>
                                    <View style={S.r8}>
                                      <View style={[S.iconCircle28, {backgroundColor:isExpanded? t.accent+'22':t.surface2}]}>
                                        <Icon name={iconFor(p.name)} size={14} color={isExpanded? t.accent:t.muted} />
                                      </View>
                                      <View style={S.flex1}>
                                        <Text style={S.h13}>{p.name}</Text>
                                        <Text style={S.small} numberOfLines={isExpanded? undefined:1}>{p.path} • {p.description.slice(0,62)}</Text>
                                      </View>
                                    </View>
                                  </View>
                                  {isExpanded && (
                                    <View style={S.pad12pt0}>
                                      <View style={S.panel}>
                                        <Text style={[S.small,{fontWeight:"600", marginBottom:4}]}>Path</Text>
                                        <Text style={S.mono}>{p.path}</Text>
                                        <Text style={[S.small,{fontWeight:"600", marginTop:8, marginBottom:4}]}>Description</Text>
                                        <Text style={S.textDesc}>{p.description}</Text>
                                      </View>
                                      <ProtocolGraph name={p.name} />
                                    </View>
                                  )}
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        ))}
                        {Object.keys(grouped).filter(k=>!order.includes(k)).map(cat=>(
                          <View key={cat} style={S.mb6}>
                            <Text style={[S.small,{fontWeight:"700", color:t.accent, marginBottom:4}]}>{cat}</Text>
                            {grouped[cat].map((p:any)=>{
                              const isExpanded = expandedProtocol===p.name;
                              return (
                                <TouchableOpacity key={p.name} activeOpacity={0.7} onPress={()=> setExpandedProtocol(isExpanded? null : p.name)} style={[S.card,{margin:0, marginBottom:8, padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: isExpanded? t.accent: t.border}]}>
                                  <View style={S.rsb12}>
                                    <View style={S.r8}>
                                      <View style={[S.iconCircle28, {backgroundColor:t.surface2}]}><Icon name={iconFor(p.name)} size={14} color={t.muted} /></View>
                                      <View style={S.flex1}><Text style={S.h13}>{p.name}</Text><Text style={S.small} numberOfLines={1}>{p.path} • {p.description.slice(0,60)}</Text></View>
                                    </View>
                                  </View>
                                  {isExpanded && (
                                    <View style={S.pad12pt0}>
                                      <View style={S.panel}>
                                        <Text style={S.mono}>{p.path}</Text>
                                        <Text style={S.textDescMt}>{p.description}</Text>
                                      </View>
                                      <ProtocolGraph name={p.name} />
                                    </View>
                                  )}
                                </TouchableOpacity>
                              );
                            })}
                          </View>
                        ))}
                        <Text style={[S.small,{marginTop:4}]}>Source: dashboard.control_center · {protocols.length} protocols · graph</Text>
                      </View>
                    )}
                  </View>
                );
              })()}
            </View>
            <View style={S.card}>
              {(()=>{
            const primary = services.filter((s:any)=> s.category==="User Services");
            const paseoStack = services.filter((s:any)=> s.category==="Paseo Stack");
            const running = services.filter((s:any)=> s.status==="running").length;
            const failed = services.filter((s:any)=> s.status==="failed").length;
            const renderRow = (s:any, isLast:boolean)=>{
              const isExpanded = expandedService===s.name;
              return (
                <TouchableOpacity key={s.name} activeOpacity={0.7} onPress={()=>setExpandedService(isExpanded?null:s.name)} style={[S.row, isLast?{borderBottomWidth:0}:null, isExpanded?{backgroundColor:t.bg, borderRadius:8, paddingHorizontal:8, marginHorizontal:-4}: null]}>
                  <View style={S.flexMR8}>
                    <View style={S.rgc6}>
                      <Text style={S.label}>{s.name}</Text>
                      {s.port ? <Text style={[S.small,{backgroundColor:t.surface2, paddingHorizontal:5, paddingVertical:1, borderRadius:4}]}>:{s.port}</Text> : null}
                      {s.latencyMs!==undefined ? <Text style={[S.small,{color: s.latencyMs>800? t.warn:t.muted}]}>{s.latencyMs}ms</Text> : null}
                    </View>
                    <Text style={S.small} numberOfLines={isExpanded? undefined:1}>{s.details || s.status}</Text>
                    {!isExpanded && s.lastAccess ? <Text style={S.small}>last: {formatLastAccess(s.lastAccess, s.lastAccessRelative)}</Text> : null}
                    {s.uptime!==undefined && !isExpanded ? <Text style={S.small}>{(s.uptime/3600).toFixed(1)}h up • {s.memoryMb? s.memoryMb+"MB • ":""}{s.restartCount? `restarts ${s.restartCount}`:""}</Text> : null}
                    {isExpanded && <View style={[S.mt6, {gap:3}]}>
                      <Text style={S.mono}>desc: {s.description}</Text>
                      <Text style={S.mono}>status: {s.status}{s.systemdActive? ` • systemd ${s.systemdActive}`:""}{s.pid?` • pid ${s.pid}`:""}</Text>
                      {s.uptime!==undefined && <Text style={S.mono}>uptime: {(s.uptime/3600).toFixed(1)}h ({Math.floor(s.uptime/86400)}d)</Text>}
                      {s.memoryMb!==undefined && <Text style={S.mono}>memory: {s.memoryMb} MB</Text>}
                      {s.restartCount!==undefined && <Text style={S.mono}>restarts: {s.restartCount}</Text>}
                      {s.listening && <Text style={S.mono}>port: {s.listening}</Text>}
                      {s.version ? <Text style={S.mono}>version: {s.version}</Text> : null}
                      {s.healthUrl ? <Text style={S.mono}>check: {s.checkCmd}</Text> : <Text style={S.mono}>check: {s.checkCmd}</Text>}
                      {s.lastLog ? <Text style={[S.mono,{color:t.muted}]} numberOfLines={2}>log: {s.lastLog.slice(0,120)}</Text> : null}
                      {s.lastAccess ? <Text style={S.mono}>lastAccess: {new Date(s.lastAccess).toLocaleString()} • {formatLastAccess(s.lastAccess, s.lastAccessRelative)}</Text> : <Text style={S.mono}>lastAccess: —</Text>}
                      <Text style={S.mono}>last check: {s.lastCheck? new Date(s.lastCheck).toLocaleTimeString():""}</Text>
                    </View>}
                  </View>
                  <View style={S.rgc8}>
                    <Badge status={s.status} t={t} S={S} />
                    <TouchableOpacity onPress={(e:any)=>{ e.stopPropagation?.(); handleRestart(s.name); }} disabled={busy===s.name} style={[S.btn, {backgroundColor: busy===s.name? t.muted : t.accent, opacity: busy===s.name?0.6:1}]}>
                      <Text style={S.btnT}>{busy===s.name?"…":"Restart"}</Text>
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
              );
            };
            return (<>
              <View style={S.cardHeader}>
                <View style={S.r8}>
                  <View style={S.iconCircle}><Icon name="Server" size={14} color={t.accent} /></View>
                  <View style={S.flex1}>
                    <Text style={S.h13}>Services {running}/{services.length} running{failed? ` • ${failed} failed`: ""}</Text>
                    <Text style={S.small}>{running} running • {services.length} total{failed? ` • ${failed} failed`:""}</Text>
                  </View>
                </View>
              </View>
              {services.length===0 ? <Text style={S.small}>Loading…</Text> : <>
                <Text style={[S.small,{fontWeight:"600", marginBottom:4, color:t.accent}]}>User Services</Text>
                {primary.map((s:any,i:number)=> renderRow(s, i===primary.length-1))}
                <TouchableOpacity onPress={()=>setShowPaseoStack(v=>!v)} style={[S.rsb, {marginTop:12, paddingVertical:8, borderTopWidth:1, borderTopColor:t.border, paddingHorizontal:4}]}>
                  <Text style={[S.small,{fontWeight:"600"}]}>Paseo Stack ({paseoStack.length}) • {paseoStack.filter((x:any)=>x.status==="running").length} running</Text>
                  <Text style={[S.small,{color:t.accent}]}>{showPaseoStack?"hide":"show"}</Text>
                </TouchableOpacity>
                {showPaseoStack && paseoStack.map((s:any,i:number)=> renderRow(s, i===paseoStack.length-1))}
              </>}
              {sysServices.length>0 && <View style={[S.mt12, S.sectionSep]}>
                <Text style={[S.small,{marginBottom:6}]}>System services ({sysServices.length})</Text>
                {sysServices.slice(0,8).map((s:any,i:number)=><View key={i} style={S.row}><View style={S.flex1}><Text style={S.label}>{s.name}</Text><Text style={S.small} numberOfLines={1}>{s.description.slice(0,60)}</Text></View><Badge status={s.active==="active"? "running": s.active} t={t} S={S} /></View>)}
              </View>}
            </>);
          })()}
            </View>

              <View style={S.card}>
                <TouchableOpacity activeOpacity={0.7} onPress={()=>setShowContainers(v=>!v)} style={S.cardHeader}>
                  <View style={S.r8}>
                    <View style={S.iconCircle}><Icon name="Box" size={14} color={t.accent} /></View>
                    <View style={S.flex1}>
                      <Text style={S.h13}>Containers {containers.length ? `(${containers.length})` : ""}</Text>
                      <Text style={S.small}>{containers.length ? `${containers.filter((c:any)=>c.status==="running").length} running • ${containers.length} total` : "No containers"}</Text>
                    </View>
                  </View>
                </TouchableOpacity>
                {showContainers && (
                  containers.length===0 ? <Text style={[S.small,{marginTop:8}]}>No containers</Text> :
                    containers.map((c:any,i:number)=><View key={i} style={S.row}>
                      <View style={S.flex1}><Text style={S.label}>{c.name}</Text><Text style={S.small}>{c.image.slice(0,50)} • {c.ports.join(", ")||"no ports"}</Text></View>
                      <View style={[S.rg6, {alignItems:"center"}]}><Badge status={c.status} t={t} S={S} />
                        <TouchableOpacity onPress={()=>handleContainer(c.name,"restart")} disabled={busy===c.name+"restart"} style={[S.btn,{backgroundColor:t.accent}]}><Text style={S.btnT}>↻</Text></TouchableOpacity>
                        <TouchableOpacity onPress={()=>handleContainer(c.name, c.status==="running"?"stop":"start")} style={[S.btn,{backgroundColor: c.status==="running"? t.warn:t.success}]}><Text style={S.btnT}>{c.status==="running"?"Stop":"Start"}</Text></TouchableOpacity>
                      </View>
                    </View>)
                )}
              </View>
            </></View>) : null}
         </>}

        {tab==="brief" && <>
          {/* Header card */}
          <View style={S.card}>
            <View style={[S.rsb, {backgroundColor:t.bg, padding:12, borderRadius:8, borderWidth:1, borderColor:t.border}]}>
              <View style={S.r10}>
                <View style={S.iconLgA}><Icon name="BookOpen" size={16} color={t.accent} /></View>
                <View style={S.flex1}>
                  <Text style={S.textBold15}>Daily & Weekly Briefs</Text>
                  <Text style={[S.small,{marginTop:2}]}>{brief ? `Updated ${new Date(brief.updatedAt).toLocaleString()}` : "Loading..."}</Text>
                </View>
              </View>
              <View style={{flexDirection:"row" as const, gap:8, alignItems:"center" as const}}>
                <TouchableOpacity disabled={!brief} onPress={()=>handleSpeak(readBriefText("all"))} style={[S.btn,{backgroundColor: isSpeaking? t.error+"22" : t.accent+"22", borderWidth:1, borderColor: isSpeaking? t.error+"60" : t.accent+"60", paddingHorizontal:14, opacity: brief?1:0.5}]}>
                  <View style={S.rgc4}>
                    <Icon name={isSpeaking? "VolumeX" : "Volume2"} size={12} color={isSpeaking? t.error : t.accent} />
                    <Text style={[S.btnT,{color: isSpeaking? t.error : t.accent}]}>{isSpeaking? "Stop":"Read"}</Text>
                  </View>
                </TouchableOpacity>
                <TouchableOpacity onPress={()=>fetchBrief()} style={[S.btn,{backgroundColor:t.surface2, borderWidth:1, borderColor:t.border, paddingHorizontal:14}]}>
                  <View style={S.rgc4}>
                    <Icon name="RefreshCw" size={12} color={t.text} />
                    <Text style={[S.btnT,{color:t.text}]}>Refresh</Text>
                  </View>
                </TouchableOpacity>
              </View>
            </View>
          </View>
          {speakError ? (
            <View style={[S.card,{borderLeftWidth:4, borderLeftColor:t.error}]}>
              <View style={S.rgc8}>
                <Icon name="AlertTriangle" size={14} color={t.error} />
                <Text style={S.textError12}>{speakError}</Text>
              </View>
            </View>
          ) : null}
          {brief ? <>
            {/* Error indicator — show if any brief contains "Error" */}
            {(brief.morningDigest?.startsWith("Error") || brief.techBrief?.startsWith("Error") || brief.weeklyBrief?.startsWith("Error")) && (
              <View style={[S.card,{borderLeftWidth:4, borderLeftColor:t.error}]}>
                <View style={[S.rgc8, {padding:4}]}>
                  <Icon name="AlertTriangle" size={14} color={t.error} />
                  <Text style={S.textError12}>Some briefs failed to load</Text>
                </View>
                {brief.morningDigest?.startsWith("Error") && <Text style={[S.mono,{marginTop:4, color:t.error}]} numberOfLines={1}>digest: {brief.morningDigest.slice(0,80)}</Text>}
                {brief.techBrief?.startsWith("Error") && <Text style={[S.mono,{marginTop:2, color:t.error}]} numberOfLines={1}>tech: {brief.techBrief.slice(0,80)}</Text>}
                {brief.weeklyBrief?.startsWith("Error") && <Text style={[S.mono,{marginTop:2, color:t.error}]} numberOfLines={1}>weekly: {brief.weeklyBrief.slice(0,80)}</Text>}
              </View>
            )}
            {/* Morning Digest */}
            <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedBrief(expandedBrief==="morning" ? null : "morning")} style={[S.card,{padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: expandedBrief==="morning"? t.success: t.success+"60"}]}>
              <View style={[S.briefHeader, {backgroundColor: expandedBrief==="morning"? t.success+"08" : t.bg, margin:8, marginBottom:0, borderRadius:8, borderWidth:1, borderColor: expandedBrief==="morning"? t.success+"40" : t.border}]}>
                <View style={S.r10}>
                  <View style={[S.iconLg, {backgroundColor:t.success+"22"}]}><Icon name="Sun" size={16} color={t.success} /></View>
                  <View style={S.flex1}>
                    <Text style={S.h14}>Morning Digest</Text>
                    <Text style={[S.small,{marginTop:2}]} numberOfLines={1}>{brief.morningDigest.split("\n")[1]?.slice(0,50) || "Last 24h runs, service flags, overnight activity"}</Text>
                  </View>
                </View>
                <View style={S.rgc6}>
                  <TouchableOpacity onPress={(e:any)=>{ try{ e?.stopPropagation?.(); }catch{} handleSpeak(readBriefText("morning")); }} hitSlop={8} style={{padding:2}}>
                    <Icon name={isSpeaking?"VolumeX":"Volume2"} size={14} color={isSpeaking?t.error:t.success} />
                  </TouchableOpacity>
                  <View style={[S.dotBase, {backgroundColor:brief.morningDigest?.startsWith("Error") ? t.error : t.success}]} />
                  <Icon name={expandedBrief==="morning" ? "ChevronUp" : "ChevronDown"} size={16} color={t.muted} />
                </View>
              </View>
              {expandedBrief==="morning" ? (
                <View style={S.pad12pt0}>
                  <View style={S.contentPanel}>
                    <ScrollView style={S.maxH380}><Text style={[S.small,{color:t.text, lineHeight:18}]}>{brief.morningDigest}</Text></ScrollView>
                  </View>
                </View>
              ) : (
                <View style={S.ph12pb12}>
                  <View style={S.previewInner}>
                    <Text style={[S.small,{color:t.muted, lineHeight:16}]} numberOfLines={2}>{brief.morningDigest.split("\n").slice(2,5).join(" · ").slice(0,140) || "No preview available"}</Text>
                  </View>
                </View>
              )}
            </TouchableOpacity>
            {/* Tech Briefings */}
            <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedBrief(expandedBrief==="tech" ? null : "tech")} style={[S.card,{padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: expandedBrief==="tech"? t.accent: t.accent+"60"}]}>
              <View style={[S.briefHeader, {backgroundColor: expandedBrief==="tech"? t.accent+"08" : t.bg, margin:8, marginBottom:0, borderRadius:8, borderWidth:1, borderColor: expandedBrief==="tech"? t.accent+"40" : t.border}]}>
                <View style={S.r10}>
                  <View style={S.iconLgA}><Icon name="Lightbulb" size={16} color={t.accent} /></View>
                  <View style={S.flex1}>
                    <Text style={S.h14}>Tech Briefings</Text>
                    <Text style={[S.small,{marginTop:2}]} numberOfLines={1}>Latest AI & tooling updates</Text>
                  </View>
                </View>
                <View style={S.rgc6}>
                  <TouchableOpacity onPress={(e:any)=>{ try{ e?.stopPropagation?.(); }catch{} handleSpeak(readBriefText("tech")); }} hitSlop={8} style={{padding:2}}>
                    <Icon name={isSpeaking?"VolumeX":"Volume2"} size={14} color={isSpeaking?t.error:t.accent} />
                  </TouchableOpacity>
                  <View style={[S.dotBase, {backgroundColor:brief.techBrief?.startsWith("Error") ? t.error : t.accent}]} />
                  <Icon name={expandedBrief==="tech" ? "ChevronUp" : "ChevronDown"} size={16} color={t.muted} />
                </View>
              </View>
              {expandedBrief==="tech" ? (
                <View style={S.pad12pt0}>
                  <View style={S.contentPanel}>
                    <ScrollView style={S.maxH380}><Text style={[S.small,{color:t.text, lineHeight:18}]}>{brief.techBrief.slice(0,5000)}</Text></ScrollView>
                  </View>
                </View>
              ) : (
                <View style={S.ph12pb12}>
                  <View style={S.previewInner}>
                    <Text style={[S.small,{color:t.muted, lineHeight:16}]} numberOfLines={2}>{brief.techBrief.split("\n").filter((l:string)=>l.startsWith("###")||l.startsWith("1.")).slice(0,2).join(" · ").slice(0,140) || "No preview available"}</Text>
                  </View>
                </View>
              )}
            </TouchableOpacity>
            {/* Weekly Brief */}
            <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedBrief(expandedBrief==="weekly" ? null : "weekly")} style={[S.card,{padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: expandedBrief==="weekly"? t.warn: t.warn+"60"}]}>
              <View style={[S.briefHeader, {backgroundColor: expandedBrief==="weekly"? t.warn+"08" : t.bg, margin:8, marginBottom:0, borderRadius:8, borderWidth:1, borderColor: expandedBrief==="weekly"? t.warn+"40" : t.border}]}>
                <View style={S.r10}>
                  <View style={[S.iconLg, {backgroundColor:t.warn+"22"}]}><Icon name="Calendar" size={16} color={t.warn} /></View>
                  <View style={S.flex1}>
                    <Text style={S.h14}>Weekly Brief</Text>
                    <Text style={[S.small,{marginTop:2}]} numberOfLines={1}>Friday proof · 7 systems · {new Date().toLocaleDateString()}</Text>
                  </View>
                </View>
                <View style={S.rgc6}>
                  <TouchableOpacity onPress={(e:any)=>{ try{ e?.stopPropagation?.(); }catch{} handleSpeak(readBriefText("weekly")); }} hitSlop={8} style={{padding:2}}>
                    <Icon name={isSpeaking?"VolumeX":"Volume2"} size={14} color={isSpeaking?t.error:t.warn} />
                  </TouchableOpacity>
                  <View style={[S.dotBase, {backgroundColor:brief.weeklyBrief?.startsWith("Error") ? t.error : brief.weeklyBrief?.includes("No weekly brief") ? t.muted : t.warn}]} />
                  <Icon name={expandedBrief==="weekly" ? "ChevronUp" : "ChevronDown"} size={16} color={t.muted} />
                </View>
              </View>
              {expandedBrief==="weekly" ? (
                <View style={S.pad12pt0}>
                  <View style={S.contentPanel}>
                    <ScrollView style={S.maxH380}><Text style={[S.small,{color:t.text, lineHeight:18}]}>{brief.weeklyBrief || "No weekly brief yet"}</Text></ScrollView>
                  </View>
                </View>
              ) : (
                <View style={S.ph12pb12}>
                  <View style={S.previewInner}>
                    <Text style={[S.small,{color:t.muted, lineHeight:16}]} numberOfLines={2}>{(brief.weeklyBrief||"").split("\n").slice(2,4).join(" · ").slice(0,140) || "No weekly brief yet"}</Text>
                  </View>
                </View>
              )}
            </TouchableOpacity>
            {/* Available briefs */}
            {brief?.availableBriefs?.length ? (
              <View style={S.card}>
                <View style={[S.rsb, {backgroundColor:t.bg, padding:12, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}]}>
                  <View style={S.r10}>
                    <View style={S.iconLgA}><Icon name="Files" size={16} color={t.accent} /></View>
                    <View style={S.flex1}>
                      <Text style={S.h14}>More Briefs ({brief.availableBriefs.length})</Text>
                      {selectedBriefName && <Text style={[S.small,{marginTop:2}]} numberOfLines={1}>Viewing: {selectedBriefName}</Text>}
                    </View>
                  </View>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}} contentContainerStyle={{flexDirection:"row" as const, gap:6}}>
                  <TouchableOpacity onPress={()=>{ setSelectedBriefName(null); setExpandedMoreBrief(null); }} style={[S.chip,{backgroundColor: !selectedBriefName? t.accent:t.surface, borderColor: !selectedBriefName? t.accent:t.border}]}>
                    <Text style={[S.small,{color: !selectedBriefName?"white":t.muted, fontWeight: !selectedBriefName?"700":"400"}]}>Default 3</Text>
                  </TouchableOpacity>
                  {brief.availableBriefs.map((b:any)=><TouchableOpacity key={b.id} onPress={()=>{ setSelectedBriefName(b.id); fetchBrief(b.id); }} style={[S.chip,{backgroundColor: selectedBriefName===b.id? t.accent:t.surface, borderColor: selectedBriefName===b.id? t.accent:t.border}]}>
                    <Text style={[S.small,{color: selectedBriefName===b.id?"white":t.muted, fontWeight: selectedBriefName===b.id?"700":"400"}]}>{b.name.slice(0,18)}</Text>
                  </TouchableOpacity>)}
                </ScrollView>
                {brief.selectedBrief ? (
                  <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedMoreBrief(expandedMoreBrief===brief.selectedBrief.id ? null : brief.selectedBrief.id)} style={{padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: expandedMoreBrief===brief.selectedBrief.id? t.accent:t.border, borderRadius:8, marginBottom:8}}>
                    <View style={[S.briefHeader, {backgroundColor: expandedMoreBrief===brief.selectedBrief.id? t.accent+"08" : t.surface, borderRadius:8}]}>
                      <View style={S.flex1}>
                        <Text style={S.h14}>{brief.selectedBrief.name}</Text>
                        <Text style={[S.small,{marginTop:2}]} numberOfLines={1}>{brief.selectedBrief.modified? new Date(brief.selectedBrief.modified).toLocaleDateString():""} · {brief.selectedBrief.content.slice(0,60).replace(/\n/g," ").slice(0,60)}</Text>
                      </View>
                      <TouchableOpacity onPress={(e:any)=>{ try{ e?.stopPropagation?.(); }catch{} handleSpeak(readBriefText("selected")); }} hitSlop={8} style={{padding:2, marginRight:8}}>
                        <Icon name={isSpeaking?"VolumeX":"Volume2"} size={14} color={isSpeaking?t.error:t.accent} />
                      </TouchableOpacity>
                      <Icon name={expandedMoreBrief===brief.selectedBrief.id ? "ChevronUp" : "ChevronDown"} size={16} color={t.muted} />
                    </View>
                    {expandedMoreBrief===brief.selectedBrief.id && (
                      <View style={S.pad12pt0}>
                        <View style={S.contentPanel}>
                          <ScrollView style={S.maxH380}><Text style={[S.small,{color:t.text, lineHeight:18}]}>{brief.selectedBrief.content}</Text></ScrollView>
                        </View>
                      </View>
                    )}
                  </TouchableOpacity>
                ) : selectedBriefName ? (
                  <View style={S.pad12ac6}>
                    <Icon name="Loader" size={14} color={t.muted} />
                    <Text style={[S.small,{color:t.muted}]}>Loading {selectedBriefName}...</Text>
                  </View>
                ) : null}
                {!brief.selectedBrief && brief.availableBriefs.slice(0,6).map((b:any)=>(
                  <TouchableOpacity key={b.id+"_card"} activeOpacity={0.7} onPress={()=>{ setSelectedBriefName(b.id); fetchBrief(b.id); }} style={{padding:0, overflow:"hidden", borderLeftWidth:3, borderLeftColor: t.muted+"60", borderRadius:8, marginBottom:6}}>
                    <View style={[S.briefCardHeader, {backgroundColor:t.surface, borderRadius:8}]}>
                      <View style={S.flex1}>
                        <Text style={S.textSemi13}>{b.name}</Text>
                        <Text style={[S.small,{marginTop:2}]} numberOfLines={1}>{b.preview?.slice(0,80) || b.path.split("/").pop()?.slice(0,40)}</Text>
                      </View>
                      <Icon name="ChevronRight" size={14} color={t.muted} />
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
          </> : (
            /* Empty / Loading state */
            <View style={S.card}>
              <View style={S.centerPv24}>
                <View style={S.loadingSpinner}>
                  <Icon name="Loader" size={20} color={t.muted} />
                </View>
                <Text style={S.textSemi14}>Loading briefs...</Text>
                <Text style={[S.small,{color:t.muted, textAlign:"center"}]}>Fetching morning digest, tech briefings, and weekly report</Text>
              </View>
            </View>
          )}
        </>}



        {tab==="worktree" && <>
          {worktreeMap ? <>
            {/* Summary tiles */}
            <View style={S.card}>
              <View style={S.cardHeader}>
                <View style={S.r8}>
                  <View style={S.iconCircle}><Icon name="GitBranch" size={14} color={t.accent} /></View>
                  <View style={S.flex1}>
                    <Text style={S.h13}>Worktree & Workspace Map</Text>
                    <Text style={S.small} numberOfLines={1}>{worktreeMap.summary.projects} projects • {worktreeMap.summary.workspaces} workspaces • {worktreeMap.summary.worktrees_active} active worktrees • {worktreeMap.summary.coordinators} coordinators • live</Text>
                  </View>
                </View>
                <TouchableOpacity onPress={fetchWorktreeMap} style={[S.btn,{backgroundColor:t.surface2, borderWidth:1, borderColor:t.border}]}><Text style={[S.small,{color:t.muted}]}>↻</Text></TouchableOpacity>
              </View>
              <Text style={[S.small,{marginBottom:6}]}>Generated {new Date(worktreeMap.generatedAt).toLocaleString()} • {worktreeMap.summary.agents_total} agents ({worktreeMap.summary.agents_running} running) • {worktreeMap.summary.schedules_active}/{worktreeMap.summary.schedules_total} schedules</Text>
              <View style={[S.rg8, {flexWrap:"wrap"}]}>
                <View style={S.summaryTile}>
                  <Text style={S.h16}>{worktreeMap.summary.projects}</Text><Text style={S.small}>projects</Text>
                  <Text style={[S.small,{fontSize:10}]}>{worktreeMap.projects.filter((p:any)=>p.kind==="git").length} git • {worktreeMap.projects.filter((p:any)=>p.kind!=="git").length} non-git</Text>
                </View>
                <View style={S.summaryTile}>
                  <Text style={S.h16}>{worktreeMap.summary.workspaces}</Text><Text style={S.small}>workspaces</Text>
                  <Text style={[S.small,{fontSize:10}]}>{worktreeMap.workspaces.filter((w:any)=>w.isolation==="worktree").length} wt • {worktreeMap.workspaces.filter((w:any)=>w.isolation==="local").length} local</Text>
                </View>
                <View style={S.summaryTile}>
                  <Text style={S.h16}>{worktreeMap.summary.worktrees_active}</Text><Text style={S.small}>worktrees</Text>
                  <Text style={[S.small,{fontSize:10}]}>{worktreeMap.summary.worktree_dirs_total} dirs • {worktreeMap.summary.orphan_dirs} orphan</Text>
                </View>
              </View>
              <View style={[S.rg8, {marginTop:8}]}>
                <View style={S.tile}>
                  <Text style={S.h14b}>{worktreeMap.summary.coordinators}</Text><Text style={S.small}>coordinators</Text><Text style={[S.small,{fontSize:10}]}>v{worktreeMap.coordinatorRegistry?.version||"?"} pool 15 LRU</Text>
                </View>
                <View style={S.tile}>
                  <Text style={S.h14b}>{worktreeMap.summary.agents_total}</Text><Text style={S.small}>agents</Text><Text style={[S.small,{fontSize:10}]}>{worktreeMap.summary.agents_running} running</Text>
                </View>
                <View style={S.tile}>
                  <Text style={S.h14b}>{worktreeMap.summary.schedules_active}/{worktreeMap.summary.schedules_total}</Text><Text style={S.small}>schedules</Text>
                </View>
              </View>
              <View style={[S.panel8, {marginTop:8}]}>
                <Text style={[S.small,{fontWeight:"600"}]}>Quick legend</Text>
                <Text style={S.mono}>worktree = git worktree (branch+HEAD) • local = plain dir • orphan = dir without git worktree • coordinator = mini-CEO owning worktree</Text>
              </View>
            </View>

            {/* Sub-tabs */}
            <View style={[S.card,{padding:8}]}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{flexDirection:"row" as const, gap:6}}>
                {(["workspaces","worktrees","projects","coordinators","agents"] as const).map(k=>(
                  <TouchableOpacity key={k} onPress={()=>setWtTab(k)} style={[S.chip,{backgroundColor: wtTab===k? t.accent:t.surface, borderColor: wtTab===k? t.accent:t.border, paddingHorizontal:12}]}>
                    <Text style={[S.small,{color: wtTab===k?"white":t.muted, fontWeight: wtTab===k?"700":"400"}]}>{k} {k==="workspaces"? `(${worktreeMap.workspaces.length})`: k==="worktrees"? `(${worktreeMap.worktrees.length})`: k==="projects"? `(${worktreeMap.projects.length})`: k==="coordinators"? `(${worktreeMap.summary.coordinators})`: `(${worktreeMap.summary.agents_total})`}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {(wtTab==="workspaces") && (
                <View style={[S.rg6, {marginTop:8, flexWrap:"wrap"}]}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{flexDirection:"row" as const, gap:6}}>
                    <TouchableOpacity onPress={()=>setWtProjectFilter(null)} style={[S.chip,{backgroundColor: !wtProjectFilter? t.accent+"22":t.surface, borderColor: !wtProjectFilter? t.accent:t.border}]}><Text style={[S.small,{color: !wtProjectFilter? t.accent:t.muted}]}>All projects</Text></TouchableOpacity>
                    {Array.from(new Set(worktreeMap.workspaces.map((w:any)=>w.project).filter(Boolean))).slice(0,8).map((proj:any)=>(
                      <TouchableOpacity key={proj} onPress={()=>setWtProjectFilter(wtProjectFilter===proj? null: proj)} style={[S.chip,{backgroundColor: wtProjectFilter===proj? t.accent:t.surface, borderColor: wtProjectFilter===proj? t.accent:t.border}]}><Text style={[S.small,{color: wtProjectFilter===proj? "white":t.muted}]}>{String(proj).slice(0,16)}</Text></TouchableOpacity>
                    ))}
                  </ScrollView>
                  <View style={S.rg4}>
                    <TouchableOpacity onPress={()=>setWtIsolationFilter(wtIsolationFilter==="worktree"? null:"worktree")} style={[S.btn,{backgroundColor: wtIsolationFilter==="worktree"? t.accent:t.surface, borderWidth:1, borderColor:t.border, paddingHorizontal:8}]}><Text style={[S.small,{color: wtIsolationFilter==="worktree"?"white":t.muted}]}>wt</Text></TouchableOpacity>
                    <TouchableOpacity onPress={()=>setWtIsolationFilter(wtIsolationFilter==="local"? null:"local")} style={[S.btn,{backgroundColor: wtIsolationFilter==="local"? t.accent:t.surface, borderWidth:1, borderColor:t.border, paddingHorizontal:8}]}><Text style={[S.small,{color: wtIsolationFilter==="local"?"white":t.muted}]}>local</Text></TouchableOpacity>
                  </View>
                </View>
              )}
            </View>

            {wtTab==="workspaces" && (
              <View style={S.mhLayout}>
                {(()=>{
                  let filtered = worktreeMap.workspaces as any[];
                  if(wtProjectFilter) filtered = filtered.filter((w:any)=>w.project===wtProjectFilter);
                  if(wtIsolationFilter) filtered = filtered.filter((w:any)=>w.isolation===wtIsolationFilter);
                  if(filtered.length===0) return <View style={S.card}><Text style={S.small}>No workspaces for filter</Text></View>;
                  return filtered.map((w:any,i:number)=>{
                    const branchShort = w.branch ? String(w.branch).replace("refs/heads/","") : "—";
                    const cwdShort = String(w.cwd).replace("/home/x/.paseo/worktrees/3h9qcdkg/","~/.paseo/").replace("/run/media/x/2BFD-AF42","~/.main").replace("/home/x","~");
                    return (
                      <View key={w.workspaceId||i} style={[S.card,{margin:0, marginBottom:8, borderLeftWidth:3, borderLeftColor: w.isolation==="worktree"? t.accent: t.muted}]}>
                        <View style={S.rsb}>
                          <Text style={[S.label,{fontWeight:"700", flex:1}]} numberOfLines={1}>{w.name}</Text>
                          <View style={[S.badge,{backgroundColor: w.isolation==="worktree"? t.accent:t.surface2, borderWidth:1, borderColor:t.border}]}><Text style={[S.badgeT,{color: w.isolation==="worktree"?"white":t.muted}]}>{w.isolation}</Text></View>
                        </View>
                        <Text style={S.mono} numberOfLines={1}>{cwdShort}</Text>
                        <View style={{flexDirection:"row", flexWrap:"wrap", gap:6, marginTop:6, alignItems:"center"}}>
                          <View style={[S.chip,{backgroundColor:t.accent+"15", borderColor:t.accent+"40"}]}><Text style={[S.small,{color:t.accent}]}>{w.project||"no-project"}</Text></View>
                          <View style={[S.chip,{backgroundColor:t.surface2, borderColor:t.border}]}><Text style={S.mono}>{branchShort} {w.head? `• ${w.head}`:""}</Text></View>
                          {w.coordinatorProject ? <View style={[S.chip,{backgroundColor:t.success+"15", borderColor:t.success+"40"}]}><Text style={[S.small,{color:t.success}]}>coord:{w.coordinatorProject}</Text></View> : <View style={[S.chip,{backgroundColor:t.warn+"12", borderColor:t.border}]}><Text style={[S.small,{color:t.muted}]}>no coord</Text></View>}
                          <Text style={[S.small,{backgroundColor: w.agents? t.success+"22":t.surface2, paddingHorizontal:6, paddingVertical:2, borderRadius:4}]}>{w.agents} agents</Text>
                        </View>
                        <Text style={[S.small,{marginTop:6, color:t.muted}]} numberOfLines={1}>{w.workspaceId} {w.agentNames?.length? `• ${w.agentNames.join(", ")}`:""}</Text>
                      </View>
                    );
                  });
                })()}
              </View>
            )}

            {wtTab==="worktrees" && (
              <View style={S.mhLayout}>
                {worktreeMap.worktrees.map((wt:any,i:number)=>{
                  const pathShort = String(wt.path).replace("/home/x/.paseo/worktrees/3h9qcdkg/","~/.paseo/").replace("/run/media/x/2BFD-AF42","~/.main");
                  const branchShort = wt.branch ? String(wt.branch).replace("refs/heads/","") : "—";
                  return (
                    <View key={wt.path||i} style={[S.card,{margin:0, marginBottom:8, borderLeftWidth:3, borderLeftColor: t.success}]}>
                      <Text style={[S.label,{fontWeight:"700"}]} numberOfLines={1}>{pathShort}</Text>
                      <Text style={S.mono} numberOfLines={1}>{branchShort} • {String(wt.head||"").slice(0,7)} • active</Text>
                    </View>
                  );
                })}
                {worktreeMap.orphanDirs.length ? (
                  <View style={[S.card,{margin:0, marginTop:8}]}>
                    <Text style={[S.small,{fontWeight:"700", marginBottom:6}]}>Orphan dirs ({worktreeMap.orphanDirs.length}) — not in git worktree list</Text>
                    {worktreeMap.orphanDirs.map((d:string)=>(
                      <View key={d} style={{flexDirection:"row", justifyContent:"space-between", paddingVertical:4, borderBottomWidth:1, borderBottomColor:t.border+"30"}}>
                        <Text style={S.mono}>{d}</Text><Text style={[S.small,{color:t.warn}]}>orphan</Text>
                      </View>
                    ))}
                    <Text style={[S.small,{marginTop:6}]}>All dirs on disk: {worktreeMap.allWorktreeDirs.join(", ")}</Text>
                  </View>
                ): null}
              </View>
            )}

            {wtTab==="projects" && (
              <View style={S.mhLayout}>
                {worktreeMap.projects.map((p:any,i:number)=>(
                  <View key={p.projectId||i} style={[S.card,{margin:0, marginBottom:8, borderLeftWidth:3, borderLeftColor: p.kind==="git"? t.success:t.muted}]}>
                    <View style={S.rs}>
                      <Text style={[S.label,{fontWeight:"700"}]}>{p.name}</Text>
                      <View style={[S.badge,{backgroundColor: p.kind==="git"? t.success:t.warn}]}><Text style={S.badgeT}>{p.kind}</Text></View>
                    </View>
                    <Text style={S.mono} numberOfLines={1}>{p.path}</Text>
                    <Text style={S.small} numberOfLines={1}>{p.projectId}</Text>
                  </View>
                ))}
              </View>
            )}

            {wtTab==="coordinators" && (
              <View style={S.mhLayout}>
                {worktreeMap.coordinatorRegistry ? Object.entries(worktreeMap.coordinatorRegistry.coordinators as any).map(([cid, c]:any)=>{
                  const cc:any=c;
                  const cwdShort = String(cc.cwd||"").replace("/home/x/.paseo/worktrees/3h9qcdkg/","~/.paseo/").replace("/run/media/x/2BFD-AF42","~/.main");
                  return (
                    <View key={cid} style={[S.card,{margin:0, marginBottom:8, borderLeftWidth:3, borderLeftColor: cc.status==="idle"? t.success:t.warn}]}>
                      <View style={S.rs}>
                        <Text style={[S.label,{fontWeight:"700"}]}>{cc.project}</Text>
                        <Text style={[S.small,{backgroundColor: cc.kind==="worktree"? t.accent+"22":t.surface2, paddingHorizontal:6, paddingVertical:2, borderRadius:4, color: cc.kind==="worktree"? t.accent:t.muted}]}>{cc.kind||"persistent"} • {cc.status}</Text>
                      </View>
                      <Text style={S.mono} numberOfLines={1}>{cwdShort}</Text>
                      <Text style={S.small}>{cid.slice(0,8)} • {cc.workspaceId?.slice(0,10)} {cc.branch? `• ${String(cc.branch).replace("refs/heads/","")}`:""} {cc.labels?.dept? `• dept:${cc.labels.dept}`:""}</Text>
                    </View>
                  );
                }) : <View style={S.card}><Text style={S.small}>No registry</Text></View>}
                <View style={[S.card,{margin:0, marginTop:8, backgroundColor:t.bg}]}>
                  <Text style={[S.small,{fontWeight:"600"}]}>Pool</Text>
                  <Text style={S.mono}>kind: {worktreeMap.coordinatorRegistry?.pool?.kind} • max_active {worktreeMap.coordinatorRegistry?.pool?.max_active} • swimlanes {worktreeMap.coordinatorRegistry?.pool?.swimlanes} • sticky {worktreeMap.coordinatorRegistry?.pool?.sticky_hours}h</Text>
                  <Text style={S.small}>{worktreeMap.coordinatorRegistry?.pool?.pinned?.note||""}</Text>
                </View>
              </View>
            )}

            {wtTab==="agents" && (
              <View style={S.mhLayout}>
                <View style={S.card}>
                  <Text style={[S.small,{fontWeight:"600", marginBottom:6}]}>Agents by CWD ({worktreeMap.summary.agents_total})</Text>
                  {Object.entries(worktreeMap.agentsByCwd as any).sort((a:any,b:any)=>b[1]-a[1]).map(([cwd, cnt]:any)=>(
                    <View key={cwd} style={S.row}>
                      <Text style={[S.mono,{flex:1}]} numberOfLines={1}>{(cwd||"(empty)").replace("/home/x/.paseo/worktrees/3h9qcdkg/","~/.paseo/").replace("/run/media/x/2BFD-AF42","~/.main")}</Text>
                      <Text style={[S.value,{fontWeight:"700", color: (cnt as number)>5? t.accent:t.muted}]}>{String(cnt)}</Text>
                    </View>
                  ))}
                </View>
                <View style={S.card}>
                  <Text style={[S.small,{fontWeight:"600", marginBottom:4}]}>Schedules ({worktreeMap.schedules.length})</Text>
                  {worktreeMap.schedules.slice(0,12).map((s:any)=>(
                    <View key={s.id} style={S.row}><Text style={[S.label,{flex:1}]} numberOfLines={1}>{s.name}</Text><Text style={[S.value,{color: s.status==="active"? t.success:t.muted}]}>{s.status}</Text></View>
                  ))}
                  <Text style={S.mono} numberOfLines={1}>cadence examples: {worktreeMap.schedules.slice(0,2).map((s:any)=>s.cadence).join(" | ")}</Text>
                </View>
              </View>
            )}

          </> : <View style={S.card}><Text style={S.small}>Loading worktree map…</Text></View>}
        </>}



      </ScrollView>
    </View>
  );
}
export default DashboardSurface;