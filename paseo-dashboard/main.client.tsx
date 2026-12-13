import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/react-native";
import { useRpc } from "@getpaseo/plugin/client";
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
  dashboardLogs,
  dashboardTasks,
  dashboardTaskAdd,
  dashboardTaskDone,
  dashboardAutopilot,
  dashboardPrograms,
  dashboardBrief,
  dashboardSpeak,
  dashboardControlCenter,
  dashboardWorkspaces,
  dashboardComfyuiStats,
  dashboardWorktreeMap,
} from "./contracts.shared";

type Tab = "overview"|"brief"|"tasks"|"programs"|"autopilot"|"logs"|"worktree";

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
  const logsRpc = useRpc(dashboardLogs);
  const tasksRpc = useRpc(dashboardTasks);
  const taskAddRpc = useRpc(dashboardTaskAdd);
  const taskDoneRpc = useRpc(dashboardTaskDone);
  const programsRpc = useRpc(dashboardPrograms);
  const briefRpc = useRpc(dashboardBrief);
  const speakRpc = useRpc(dashboardSpeak);
  const autopilotRpc = useRpc(dashboardAutopilot);
  const ccRpc = useRpc(dashboardControlCenter);
  const workspacesRpc = useRpc(dashboardWorkspaces);
  const comfyRpc = useRpc(dashboardComfyuiStats);
  const worktreeMapRpc = useRpc(dashboardWorktreeMap);

  // Data
  const [health, setHealth] = useState<any>(null);
  const [sys, setSys] = useState<any>(null);
  const [services, setServices] = useState<any[]>([]);
  const [sysServices, setSysServices] = useState<any[]>([]);
  const [containers, setContainers] = useState<any[]>([]);
  const [gpu, setGpu] = useState<any>(null);
  const [ollama, setOllama] = useState<any>(null);
  const [logs, setLogs] = useState<any[]>([]);
  const [logSource, setLogSource] = useState<"daemon"|"system"|"custom">("daemon");
  const [tasks, setTasks] = useState<any[]>([]);
  const [taskFilter, setTaskFilter] = useState<"pending"|"all">("pending");
  const [taskSearch, setTaskSearch] = useState("");
  const [taskProjectFilter, setTaskProjectFilter] = useState<string | null>(null);
  const [taskPriorityFilter, setTaskPriorityFilter] = useState<"H"|"M"|"L"|null>(null);
  const [taskDueFilter, setTaskDueFilter] = useState<"overdue"|"today"|null>(null);
  const [newTaskDesc, setNewTaskDesc] = useState("");
  const [newTaskProject, setNewTaskProject] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState<"H"|"M"|"L"|"">("");
  const [programs, setPrograms] = useState<any[]>([]);
  const [brief, setBrief] = useState<any>(null);
  const [expandedBrief, setExpandedBrief] = useState<"morning"|"tech"|"weekly"|null>(null);
  const [selectedBriefName, setSelectedBriefName] = useState<string | null>(null);
  const [expandedMoreBrief, setExpandedMoreBrief] = useState<string | null>(null);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [speakError, setSpeakError] = useState<string | null>(null);
  const [autopilot, setAutopilot] = useState<any>(null);
  const [autopilotFilter, setAutopilotFilter] = useState<string | null>(null);
  const [expandedTask, setExpandedTask] = useState<string | null>(null);
  const [cc, setCC] = useState<any>(null);
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [logFilter, setLogFilter] = useState<string | undefined>(undefined);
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
    try { setHealth(await healthRpc({})); } catch {}
    try { setSys(await sysRpc({})); } catch {}
    try { setGpu(await gpuRpc({})); } catch {}
    try { setOllama(await ollamaRpc({})); } catch {}
    try { setCC(await ccRpc({})); } catch {}
    try { setComfy(await comfyRpc({})); } catch {}
  }, [healthRpc, sysRpc, gpuRpc, ollamaRpc, ccRpc, comfyRpc]);
  const fetchBottomBanners = useCallback(async () => {
    try { setServices(await servicesRpc({})); } catch {}
    try { setSysServices(await sysServicesRpc({})); } catch {}
    try { setContainers(await containersRpc({})); } catch {}
    try { setWorkspaces(await workspacesRpc({})); } catch {}
  }, [servicesRpc, sysServicesRpc, containersRpc, workspacesRpc]);
  const fetchOverview = useCallback(async () => {
    await fetchOverviewCore();
    if (showBottomBanners) await fetchBottomBanners();
  }, [fetchOverviewCore, fetchBottomBanners, showBottomBanners]);
  const fetchTasks = useCallback(async () => { try { const r= await tasksRpc({filter: taskFilter}); setTasks(r.tasks); } catch {} }, [tasksRpc, taskFilter]);
  const fetchPrograms = useCallback(async () => { try { setPrograms(await programsRpc({})); } catch {} }, [programsRpc]);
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
  const fetchAutopilot = useCallback(async () => { try { setAutopilot(await autopilotRpc({})); } catch {} }, [autopilotRpc]);
  const fetchLogs = useCallback(async () => { try { setLogs(await logsRpc({ source: logSource, lines: 80, filter: logFilter })); } catch {} }, [logsRpc, logSource, logFilter]);
  const fetchWorktreeMap = useCallback(async () => { try { const r:any = await worktreeMapRpc({}); setWorktreeMap(r); } catch {} }, [worktreeMapRpc]);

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
    if (tab==="tasks") { fetchTasks(); const id=setInterval(fetchTasks, 12000); return ()=>clearInterval(id); }
    if (tab==="programs") { fetchPrograms(); const id=setInterval(fetchPrograms, 15000); return ()=>clearInterval(id); }
    if (tab==="autopilot") { fetchAutopilot(); const id=setInterval(fetchAutopilot, 8000); return ()=>clearInterval(id); }
    if (tab==="logs") { fetchLogs(); const id=setInterval(fetchLogs, 8000); return ()=>clearInterval(id); }
    if (tab==="worktree") { fetchWorktreeMap(); const id=setInterval(fetchWorktreeMap, 15000); return ()=>clearInterval(id); }
  }, [tab, fetchOverviewCore, fetchBottomBanners, showBottomBanners, fetchBrief, fetchTasks, fetchPrograms, fetchAutopilot, fetchLogs, fetchWorktreeMap]);

  const onRefresh = useCallback(async ()=>{
    setRefreshing(true);
    try{
      if(tab==="overview") { await fetchOverviewCore(); if(showBottomBanners) await fetchBottomBanners(); }
      else if(tab==="brief") await fetchBrief();
      else if(tab==="tasks") await fetchTasks();
      else if(tab==="programs") await fetchPrograms();
      else if(tab==="autopilot") await fetchAutopilot();
      else if(tab==="logs") await fetchLogs();
      else if(tab==="worktree") await fetchWorktreeMap();
    } finally{ setRefreshing(false); }
  }, [tab, fetchOverviewCore, fetchBottomBanners, showBottomBanners, fetchBrief, fetchTasks, fetchPrograms, fetchAutopilot, fetchLogs, fetchWorktreeMap]);

  const handleRestart = async (name:string)=>{
    setBusy(name); try{ await restartRpc({name}); setTimeout(fetchBottomBanners, 1500);} catch{} finally{ setTimeout(()=>setBusy(null), 1600); }
  };
  const handleContainer = async (name:string, action:"start"|"stop"|"restart")=>{
    setBusy(name+action); try{ await containerActionRpc({name, action}); setTimeout(fetchBottomBanners, 1200);} catch{} finally{ setTimeout(()=>setBusy(null),1300); }
  };
  const handleDone = async (uuid:string)=>{
    setBusy(uuid); try{ await taskDoneRpc({uuid}); setTimeout(fetchTasks, 800);} catch{} finally{ setTimeout(()=>setBusy(null),900); }
  };
  const handleAdd = async ()=>{
    if(!newTaskDesc.trim()) return;
    setBusy("add"); try{ await taskAddRpc({ description: newTaskDesc.trim(), project: newTaskProject.trim()||undefined, priority: newTaskPriority||undefined }); setNewTaskDesc(""); setNewTaskProject(""); setNewTaskPriority(""); setTimeout(fetchTasks, 600);} catch{} finally{ setTimeout(()=>setBusy(null),700); }
  };
  const handleSpeak = useCallback(async (text:string)=>{
    const clean = text.replace(/[#*_`>\-\[\]]/g," ").replace(/\s+/g," ").slice(0,600);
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
      // Try expo-audio (Paseo mobile has expo-audio for voice mode) — most reliable for paseo-speak
      let played = false;
      try{
        const Audio = require('expo-audio');
        if(Audio.createAudioPlayer){
          const player = Audio.createAudioPlayer(uri);
          (global as any).__dashboardSound = player;
          player.play();
          // poll for finish
          const check = setInterval(()=>{ try{ if(player.ended || player.playing===false) { clearInterval(check); setIsSpeaking(false); } }catch{ clearInterval(check); } }, 500);
          setTimeout(()=> { try{ player.pause?.(); }catch{} clearInterval(check); setIsSpeaking(false); }, 30000);
          played = true;
        }
      } catch{}
      if(!played){
        try{
          const { Sound } = require('expo-av');
          const { sound } = await Sound.createAsync({ uri }, { shouldPlay:true });
          (global as any).__dashboardSound = sound;
          sound.setOnPlaybackStatusUpdate((s:any)=>{ if(s.didJustFinish){ setIsSpeaking(false); sound.unloadAsync(); }});
          setTimeout(()=> { try{ sound.stopAsync?.(); sound.unloadAsync?.(); }catch{} setIsSpeaking(false); }, 30000);
          played = true;
        } catch{}
      }
      if(!played && w && w.Audio){
        try{
          const audio = new w.Audio(uri);
          (global as any).__dashboardSound = audio;
          audio.onended = ()=> setIsSpeaking(false);
          audio.onerror = (e:any)=> { setIsSpeaking(false); setSpeakError("Audio play error"); };
          await audio.play();
          played = true;
        } catch(e:any){ setSpeakError("Audio play failed: "+String(e.message||e).slice(0,100)); }
      }
      if(!played){
        setIsSpeaking(false);
        setSpeakError("No audio player found (expo-audio / expo-av / Web Audio all failed) — check Paseo app audio permission");
      }
    } catch(e:any){ setIsSpeaking(false); setSpeakError(String(e?.message||e).slice(0,120)); }
  }, [isSpeaking, speakRpc]);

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
  }), [t, layout.compact]);

  const Badge = ({status}:{status:string})=>{
    const c = status==="running"||status==="ok"||status==="healthy"||status==="active" ? t.success : status==="degraded"||status==="warn" ? t.warn : t.error;
    if(status==="stopped"||status==="failed") return <View style={[S.badge,{backgroundColor: status==="failed"?t.error:t.warn}]}><Text style={S.badgeT}>{status.toUpperCase()}</Text></View>;
    return <View style={[S.badge,{backgroundColor:c}]}><Text style={S.badgeT}>{status.toUpperCase()}</Text></View>;
  };
  const formatLastAccess = (iso?: string, rel?: string)=>{
    if(rel) return rel;
    if(!iso) return undefined;
    const ts = new Date(iso).getTime();
    if(!isFinite(ts)) return undefined;
    const diffMs = Date.now() - ts;
    if(diffMs < 0) return 'just now';
    const sec = Math.floor(diffMs/1000);
    if(sec < 60) return `${sec}s ago`;
    const min = Math.floor(sec/60);
    if(min < 60) return `${min}m ago`;
    const hr = Math.floor(min/60);
    if(hr < 24) return `${hr}h ago`;
    const day = Math.floor(hr/24);
    if(day < 30) return `${day}d ago`;
    const mon = Math.floor(day/30);
    if(mon < 12) return `${mon}mo ago`;
    return `${Math.floor(mon/12)}y ago`;
  };

  const tabs: {id:Tab,label:string}[] = [
    {id:"overview",label:"Overview"},
    {id:"worktree",label:"Worktree"},
    {id:"brief",label:"Brief"},
    {id:"tasks",label:"Tasks"},
    {id:"programs",label:"Programs"},
    {id:"autopilot",label:"Autopilot"},
    {id:"logs",label:"Logs"},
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

      <ScrollView style={{flex:1}} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}>

        {tab==="overview" && <>
          {health && <TouchableOpacity activeOpacity={0.7} onPress={()=>{ const willExpand = !expandedHealth; setExpandedHealth(willExpand); if(!willExpand) setExpandedSystemDetail(false); }} style={S.card}>
            <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
              <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Heart" size={14} color={t.accent} /></View>
                <View style={{flex:1}}>
                  <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Health {health.score}/100</Text>
                  <Text style={S.small}><Text style={{color: health.status==="healthy"||health.status==="ok"?t.success:t.warn}}>{health.status}</Text> • {health.components?.length||0} components</Text>
                </View>
              </View>
              <View style={{width:36,height:36,borderRadius:18,borderWidth:2, borderColor: health.score>=80?t.success:health.score>=50?t.warn:t.error, justifyContent:"center", alignItems:"center"}}>
                <Text style={{color: health.score>=80?t.success:health.score>=50?t.warn:t.error, fontWeight:"700", fontSize:12}}>{health.score}</Text>
              </View>
            </View>
            {/* Health preview tiles: GPU • Temperature • VPN wg / VRAM-Disk */}
            <View style={{flexDirection:"row", gap:8, marginTop:8}}>
              {/* Tile 1: GPU utilization + name */}
              <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:4, marginBottom:2}}>
                  <Icon name="Gauge" size={12} color={t.muted} />
                  <Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>GPU</Text>
                </View>
                <Text style={{color:t.text, fontWeight:"700", fontSize:13}} numberOfLines={1}>{gpu?.available ? (gpu.utilization!=null ? `${gpu.utilization}%` : "—") : (gpu ? "no GPU" : "…")}</Text>
                <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{gpu?.available && gpu.name ? gpu.name.split(" ").slice(0,2).join(" ") : gpu?.available ? "NVIDIA" : "unavailable"}</Text>
                <View style={{height:3, backgroundColor:t.surface2, borderRadius:2, marginTop:6, width:"100%", overflow:"hidden"}}>
                  <View style={{height:3, width: `${gpu?.available && gpu.utilization!=null ? Math.min(100, gpu.utilization) : 0}%`, backgroundColor: gpu?.utilization!=null && gpu.utilization>80 ? t.error : gpu?.utilization!=null && gpu.utilization>60 ? t.warn : t.success, borderRadius:2}} />
                </View>
              </View>
              {/* Tile 2: Temperature */}
              <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:4, marginBottom:2}}>
                  <Icon name="Thermometer" size={12} color={t.muted} />
                  <Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>TEMP</Text>
                </View>
                <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>{gpu?.available && gpu.temperature!=null ? `${gpu.temperature}°C` : "—"}</Text>
                <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{gpu?.available && gpu.temperature!=null ? (gpu.temperature>80 ? "hot" : gpu.temperature>60 ? "warm" : "normal") : "no sensor"}</Text>
                <View style={{height:3, backgroundColor:t.surface2, borderRadius:2, marginTop:6, width:"100%", overflow:"hidden"}}>
                  <View style={{height:3, width: `${gpu?.available && gpu.temperature!=null ? Math.min(100, Math.max(0, (gpu.temperature/100)*100)) : 0}%`, backgroundColor: gpu?.temperature!=null && gpu.temperature>80 ? t.error : gpu?.temperature!=null && gpu.temperature>60 ? t.warn : t.success, borderRadius:2}} />
                </View>
              </View>
              {/* Tile 3: VPN wg profile • VRAM-Disk */}
              {(()=>{
                const vpn = (sys as any)?.vpn;
                const vpnActive = !!vpn?.active && !!vpn?.interface;
                const vpnIface = vpn?.interface;
                if (vpnActive) {
                  return (
                    <View style={{flex:1, backgroundColor: t.success+"14", borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor: t.success+"40"}}>
                      <View style={{flexDirection:"row", alignItems:"center", gap:4, marginBottom:2}}>
                        <Icon name="Shield" size={12} color={t.success} />
                        <Text style={[S.small,{fontWeight:"700", color:t.success, fontSize:10}]}>VPN</Text>
                      </View>
                      <Text style={{color:t.success, fontWeight:"700", fontSize:13}} numberOfLines={1}>{vpnIface}</Text>
                      <Text style={[S.small,{fontSize:10, marginTop:1, color:t.success}]} numberOfLines={1}>active</Text>
                      <View style={{height:3, backgroundColor:t.surface2, borderRadius:2, marginTop:6, width:"100%", overflow:"hidden"}}>
                        <View style={{height:3, width: "100%", backgroundColor: t.success, borderRadius:2}} />
                      </View>
                    </View>
                  );
                }
                return (
                  <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border, opacity:0.75}}>
                    <View style={{flexDirection:"row", alignItems:"center", gap:4, marginBottom:2}}>
                      <Icon name="ShieldOff" size={12} color={t.muted} />
                      <Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>VPN</Text>
                    </View>
                    <Text style={{color:t.muted, fontWeight:"700", fontSize:13}} numberOfLines={1}>OFF</Text>
                    <Text style={[S.small,{fontSize:10, marginTop:1, color:t.muted}]} numberOfLines={1}>{vpnIface ? vpnIface : "off"}</Text>
                    <View style={{height:3, backgroundColor:t.surface2, borderRadius:2, marginTop:6, width:"100%", overflow:"hidden"}}>
                      <View style={{height:3, width: "0%", backgroundColor: t.muted, borderRadius:2}} />
                    </View>
                  </View>
                );
              })()}
            </View>
            <View style={{marginTop:4}}><Text style={S.small} numberOfLines={1}>{health.status} • {health.components.length} components{gpu?.available ? ` • ${gpu.name?.split(" ").slice(0,2).join(" ")||"GPU"} ${gpu.driver?`• ${gpu.driver.slice(0,10)}`:""}` : " • no GPU"}{ollama?.status ? ` • Ollama ${ollama.status}`:""}</Text></View>
            {expandedHealth ? (
              <View style={{marginTop:8}}>
                {health.components?.filter((c:any)=>c.name==="Disk").length ? health.components.filter((c:any)=>c.name==="Disk").map((c:any)=>(
                  <View key={c.name} style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border, marginBottom:6}}>
                    <View style={{flex:1, marginRight:8}}>
                      <Text style={{color:t.text, fontWeight:"600", fontSize:13}}>{c.name}</Text>
                      <Text style={S.small} numberOfLines={1}>{c.status} • {Math.round(c.score)}/100{c.details? ` • ${c.details.slice(0,60)}`:""}</Text>
                    </View>
                    <View style={[S.badge,{backgroundColor: c.status==="ok"? t.success: c.status==="degraded"? t.warn:t.error}]}><Text style={S.badgeT}>{c.status.toUpperCase()}</Text></View>
                  </View>
                )) : <Text style={S.small}>No components</Text>}
                {gpu ? (
                  <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border}}>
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
                ) : <View style={{marginTop:8}}><Text style={S.small}>GPU loading…</Text></View>}
              </View>
            ) : null}
          </TouchableOpacity>}
          {expandedHealth && sys && <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedSystemDetail(v=>!v)} style={S.card}>
            <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
              <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Cpu" size={14} color={t.accent} /></View>
                <View style={{flex:1}}>
                  <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>System</Text>
                  <Text style={S.small} numberOfLines={1}>{sys.hostname} • {sys.platform} • up {(sys.uptime/3600).toFixed(1)}h</Text>
                </View>
              </View>
              <View style={{width:36,height:36,borderRadius:18,borderWidth:2, borderColor: sys.cpu.usage>80||sys.memory.usage>80||sys.disk.usage>90? t.warn: t.success, justifyContent:"center", alignItems:"center"}}>
                <Text style={{color: sys.cpu.usage>80||sys.memory.usage>80||sys.disk.usage>90? t.warn: t.success, fontWeight:"700", fontSize:10}}>{Math.max(sys.cpu.usage,sys.memory.usage).toFixed(0)}%</Text>
              </View>
            </View>
            <View style={{flexDirection:"row", gap:8}}>
              {/* CPU tile */}
              <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:4, marginBottom:2}}><Icon name="Cpu" size={12} color={t.muted} /><Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>CPU</Text></View>
                <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>{sys.cpu.usage.toFixed(1)}%</Text>
                <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{sys.cpu.cores}c • {sys.loadavg?.[0]?.toFixed(2) ?? "—"} load</Text>
                <View style={{height:3, backgroundColor:t.surface2, borderRadius:2, marginTop:6, width:"100%", overflow:"hidden"}}>
                  <View style={{height:3, width: `${Math.min(100, sys.cpu.usage)}%`, backgroundColor: sys.cpu.usage>80? t.error : sys.cpu.usage>60? t.warn : t.success, borderRadius:2}} />
                </View>
              </View>
              {/* Memory tile */}
              <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:4, marginBottom:2}}><Icon name="MemoryStick" size={12} color={t.muted} /><Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>MEMORY</Text></View>
                <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>{sys.memory.usage.toFixed(1)}%</Text>
                <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{(sys.memory.used/1024/1024/1024).toFixed(1)}/{(sys.memory.total/1024/1024/1024).toFixed(1)} GB</Text>
                <View style={{height:3, backgroundColor:t.surface2, borderRadius:2, marginTop:6, width:"100%", overflow:"hidden"}}>
                  <View style={{height:3, width: `${Math.min(100, sys.memory.usage)}%`, backgroundColor: sys.memory.usage>80? t.error : sys.memory.usage>60? t.warn : t.success, borderRadius:2}} />
                </View>
              </View>
              {/* VRAM-Disk tile (was Disk) — shows VRAM when GPU available else disk */}
              {(()=>{
                const vram = gpu?.available && gpu.vram ? Math.round((gpu.vram.used / gpu.vram.total) * 100) : null;
                if (vram!=null) {
                  const barColor = vram>80? t.error : vram>60? t.warn : t.success;
                  return (
                    <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                      <View style={{flexDirection:"row", alignItems:"center", gap:4, marginBottom:2}}><Icon name="Database" size={12} color={t.muted} /><Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>VRAM-Disk</Text></View>
                      <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>{vram}%</Text>
                      <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{gpu.vram ? `${(gpu.vram.used/1024).toFixed(1)}/${(gpu.vram.total/1024).toFixed(1)} GB` : "—"}</Text>
                      <View style={{height:3, backgroundColor:t.surface2, borderRadius:2, marginTop:6, width:"100%", overflow:"hidden"}}><View style={{height:3, width: `${Math.min(100, vram)}%`, backgroundColor: barColor, borderRadius:2}} /></View>
                    </View>
                  );
                }
                const d = sys.disk.usage;
                const barColor = d>90? t.error : d>80? t.warn : t.success;
                return (
                  <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                    <View style={{flexDirection:"row", alignItems:"center", gap:4, marginBottom:2}}><Icon name="HardDrive" size={12} color={t.muted} /><Text style={[S.small,{fontWeight:"700", color:t.muted, fontSize:10}]}>VRAM-Disk</Text></View>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>{d.toFixed(0)}%</Text>
                    <Text style={[S.small,{fontSize:10, marginTop:1}]} numberOfLines={1}>{sys?.disk ? `${(sys.disk.used/1024/1024/1024).toFixed(0)}/${(sys.disk.total/1024/1024/1024).toFixed(0)} GB` : "—"}</Text>
                    <View style={{height:3, backgroundColor:t.surface2, borderRadius:2, marginTop:6, width:"100%", overflow:"hidden"}}><View style={{height:3, width: `${d}%`, backgroundColor: barColor, borderRadius:2}} /></View>
                  </View>
                );
              })()}
            </View>
            {expandedSystemDetail ? (
              <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border}}>
                <Text style={S.mono}>host: {sys.hostname} • {sys.platform}{sys.arch? ` • ${sys.arch}`:""} • up {(sys.uptime/3600).toFixed(1)}h ({(sys.uptime/86400).toFixed(1)}d)</Text>
                {sys.loadavg?.length ? <Text style={S.mono}>load: {sys.loadavg.map((v:any)=> Number(v).toFixed(2)).join("  ")}</Text> : null}
                <Text style={S.mono}>mem: {(sys.memory.used/1024/1024/1024).toFixed(1)}/{(sys.memory.total/1024/1024/1024).toFixed(1)} GB • {sys.memory.usage.toFixed(1)}% • free {(sys.memory.free/1024/1024/1024).toFixed(1)} GB</Text>
                <Text style={S.mono}>disk: {(sys.disk.used/1024/1024/1024).toFixed(0)}/{(sys.disk.total/1024/1024/1024).toFixed(0)} GB • {sys.disk.usage.toFixed(1)}% • free {(sys.disk.free/1024/1024/1024).toFixed(0)} GB</Text>
                <Text style={S.mono}>cpu: {sys.cpu.cores} cores • {sys.cpu.usage.toFixed(1)}%</Text>
              </View>
            ) : (
              <View style={{marginTop:8}}><Text style={S.small} numberOfLines={1}>{sys.hostname} • {sys.platform} • {(sys.memory.used/1024/1024/1024).toFixed(1)}/{(sys.memory.total/1024/1024/1024).toFixed(1)} GB mem • {(sys.disk.used/1024/1024/1024).toFixed(0)}/{(sys.disk.total/1024/1024/1024).toFixed(0)} GB disk</Text></View>
            )}
          </TouchableOpacity>}
          {comfy ? (
            <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedComfy(v=>!v)} style={S.card}>
              <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor: t.accent+"22", justifyContent:"center", alignItems:"center"}}>
                    <Icon name="Image" size={14} color={t.accent} />
                  </View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>ComfyUI Usage</Text>
                    <Text style={S.small} numberOfLines={1}>{comfy.status==="running" ? "running on :8188" : comfy.status==="stopped" ? "stopped — files on disk" : "unavailable"} • {comfy.totalRuns} total</Text>
                  </View>
                </View>
                <View style={{width:36,height:36,borderRadius:18,borderWidth:2, borderColor: comfy.status==="running"? t.success: t.warn, justifyContent:"center", alignItems:"center"}}>
                  <Text style={{color: comfy.status==="running"? t.success: t.warn, fontWeight:"700", fontSize:10}}>{comfy.status==="running"?"ON":"OFF"}</Text>
                </View>
              </View>
              <View style={{flexDirection:"row", gap:8}}>
                <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                  <Text style={{color:t.text, fontWeight:"700", fontSize:14}}>{comfy.dailyRuns}</Text>
                  <Text style={S.small}>today</Text>
                </View>
                <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                  <Text style={{color:t.text, fontWeight:"700", fontSize:14}}>{comfy.queueRemaining}</Text>
                  <Text style={S.small}>queue</Text>
                </View>
                <View style={{flex:1, backgroundColor: comfy.status==="running"? t.success+"22": t.warn+"14", borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor: comfy.status==="running"? t.success+"44": t.border}}>
                  <Text style={{color: comfy.status==="running"? t.success: t.warn, fontWeight:"700", fontSize:12}}>{comfy.status.toUpperCase()}</Text>
                  <Text style={S.small}>{comfy.lastRunAt ? new Date(comfy.lastRunAt).toLocaleDateString() : "no runs"}</Text>
                </View>
              </View>
              {expandedComfy ? (
                <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border}}>
                  <Text style={S.mono}>status: {comfy.status} • {comfy.totalRuns} total • {comfy.dailyRuns} today • queue {comfy.queueRemaining}</Text>
                  <Text style={S.mono}>last: {comfy.lastRunAt ? new Date(comfy.lastRunAt).toLocaleString() : "no runs"}</Text>
                  {comfy.recentOutputs?.length ? (
                    <View style={{marginTop:6}}>
                      <Text style={[S.small,{fontWeight:"600", marginBottom:4}]}>Recent outputs ({comfy.recentOutputs.length})</Text>
                      {comfy.recentOutputs.slice(0,5).map((o:any,i:number)=>(
                        <View key={i} style={{flexDirection:"row", justifyContent:"space-between", paddingVertical:2}}>
                          <Text style={[S.small,{flex:1}]} numberOfLines={1}>{o.name}</Text>
                          <Text style={S.mono}>{o.modified? new Date(o.modified).toLocaleDateString():""}</Text>
                        </View>
                      ))}
                    </View>
                  ) : <Text style={[S.small,{marginTop:6}]}>No recent outputs</Text>}
                </View>
              ) : (
                comfy.recentOutputs?.length ? (
                  <View style={{marginTop:8}}><Text style={S.small} numberOfLines={1}>{comfy.recentOutputs.slice(0,2).map((o:any)=>o.name).join(" • ")}</Text></View>
                ) : (
                  <View style={{marginTop:8}}><Text style={S.small}>No recent outputs yet</Text></View>
                )
              )}
            </TouchableOpacity>
          ) : (
            <View style={S.card}>
              <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Image" size={14} color={t.accent} /></View>
                  <View style={{flex:1}}><Text style={{color:t.text, fontWeight:"700", fontSize:13}}>ComfyUI Usage</Text><Text style={S.small}>Loading…</Text></View>
                </View>
                <View style={{width:36,height:36,borderRadius:18,borderWidth:2, borderColor: t.border, justifyContent:"center", alignItems:"center"}}><Text style={{color:t.muted, fontWeight:"700", fontSize:10}}>…</Text></View>
              </View>
              <View style={{marginTop:8}}><Text style={S.small}>Loading preview…</Text></View>
            </View>
          )}
          {cc && <TouchableOpacity activeOpacity={0.7} onPress={()=>setShowBottomBanners(v=>!v)} style={[S.card, {borderWidth:1, borderColor: showBottomBanners? t.accent: "transparent", backgroundColor: showBottomBanners? t.surface2: t.surface}]}>
            <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor: showBottomBanners? t.accent+"60": t.border, marginBottom:8}}>
              <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Layers" size={14} color={t.accent} /></View>
                <View style={{flex:1}}>
                  <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Control Center Snapshot</Text>
                  <Text style={S.small} numberOfLines={1}>{cc.hierarchy.coordinators} coordinators • {cc.hierarchy.workspaces} workspaces • {cc.schedules.active}/{cc.schedules.total} schedules</Text>
                </View>
              </View>
              <View style={{width:36,height:36,borderRadius:18,borderWidth:2, borderColor: t.accent, justifyContent:"center", alignItems:"center"}}>
                <Text style={{color:t.accent, fontWeight:"700", fontSize:10}}>{cc.hierarchy.coordinators}</Text>
              </View>
            </View>
            <View style={{flexDirection:"row", gap:8}}>
              <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                <Text style={{color:t.text, fontWeight:"700", fontSize:14}}>{cc.hierarchy.workspaces}</Text>
                <Text style={S.small}>workspaces</Text>
              </View>
              <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                <Text style={{color:t.text, fontWeight:"700", fontSize:14}}>{cc.schedules.active}/{cc.schedules.total}</Text>
                <Text style={S.small}>schedules</Text>
              </View>
              <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                <Text style={{color:t.text, fontWeight:"700", fontSize:14}}>{cc.agents.running}/{cc.agents.total}</Text>
                <Text style={S.small}>agents</Text>
              </View>
            </View>
            <View style={{marginTop:8}}>
              <Text style={S.small} numberOfLines={1}>{cc.hierarchy.quality} • {cc.protocols.length} protocols • {cc.hierarchy.coordinators} coordinators • preview</Text>
            </View>
           </TouchableOpacity>}
            {/* Bottom banners — hidden until Control Center Snapshot (lazy data) — same transition as Health */}
            {showBottomBanners ? (<View style={{marginTop:8}}><>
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
                  const arrow = <Text style={{color:t.muted, fontSize:10, fontWeight:'700' as const, paddingHorizontal:2}}>→</Text>;
                  const downArrow = <Text style={{color:t.muted, fontSize:10, textAlign:'center' as const}}>↓</Text>;
                  if(name.includes('Routing')){
                    const nodes = ['User','Global Main','CEO','Coordinator','Specialist','Quality','User'];
                    return (
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Flow</Text>
                        <View style={{flexDirection:'row', flexWrap:'wrap', alignItems:'center', gap:2}}>
                          {nodes.map((n,i)=>(
                            <View key={i} style={{flexDirection:'row', alignItems:'center'}}>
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
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>4 Tiers</Text>
                        <View style={{gap:4}}>
                          {tiers.map((tier,i)=>(
                            <View key={i}>
                              <View style={{flexDirection:'row', alignItems:'center', gap:6}}>
                                <View style={{width:8, height:8, borderRadius:4, backgroundColor:tier.color}} />
                                <Text style={{color:t.text, fontSize:11, fontWeight:'700' as const}}>{tier.label}</Text>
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
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Layers L0 → L4</Text>
                        <View style={{flexDirection:'row', flexWrap:'wrap', alignItems:'center', gap:2}}>
                          {layers.map((l,i)=>(
                            <View key={l.id} style={{flexDirection:'row', alignItems:'center'}}>
                              <View style={[accentBox, {minWidth:68}]}><Text style={{color:t.text, fontSize:10, fontWeight:'700' as const}}>{l.id}</Text><Text style={{color:t.muted, fontSize:9}}>{l.file}</Text></View>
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
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Gates G0 — G7</Text>
                        <View style={{flexDirection:'row', flexWrap:'wrap', gap:4}}>
                          {gates.map(g=>(
                            <View key={g.id} style={{backgroundColor: g.level==='BLOCKER'? t.error+'18': t.warn+'16', borderWidth:1, borderColor: g.level==='BLOCKER'? t.error+'40': t.warn+'40', borderRadius:6, paddingHorizontal:6, paddingVertical:4, minWidth:72}}>
                              <Text style={{color: g.level==='BLOCKER'? t.error:t.warn, fontSize:10, fontWeight:'800' as const}}>{g.id} · {g.level}</Text>
                              <Text style={{color:t.text, fontSize:10}}>{g.name}</Text>
                            </View>
                          ))}
                        </View>
                        <Text style={[S.mono,{marginTop:6}]}>G6 dual muse-spark + nemotron-3.5 consensus · G7 aislop scan ≥8.0 · G1 6 worktrees +4 branches</Text>
                      </View>
                    );
                  }
                  if(name.includes('Coordinator')){
                    return (
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>9 Coordinators</Text>
                        <View style={{flexDirection:'row', flexWrap:'wrap', gap:4}}>
                          {['global','security','home','data','cute-pony','engineering','research','ops','content'].map(c=>(
                            <View key={c} style={{backgroundColor:t.surface2, borderWidth:1, borderColor:t.border, borderRadius:6, paddingHorizontal:6, paddingVertical:3}}><Text style={{color:t.text, fontSize:10, fontWeight:'600' as const}}>{c}</Text></View>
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
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>17 Schedules · 3×NY else UTC</Text>
                        <View style={{flexDirection:'row', flexWrap:'wrap', gap:4}}>
                          {cats.map(c=>(
                            <View key={c.name} style={{backgroundColor:t.surface2, borderWidth:1, borderColor:t.border, borderRadius:6, paddingHorizontal:6, paddingVertical:4}}>
                              <Text style={{color:t.accent, fontSize:10, fontWeight:'700' as const}}>{c.label}</Text>
                              <Text style={{color:t.muted, fontSize:9}}>{c.name}</Text>
                            </View>
                          ))}
                          <View style={{backgroundColor:t.accent+'18', borderWidth:1, borderColor:t.accent+'40', borderRadius:6, paddingHorizontal:6, paddingVertical:4, justifyContent:'center'}}><Text style={{color:t.accent, fontSize:10, fontWeight:'700' as const}}>+11 more</Text></View>
                        </View>
                      </View>
                    );
                  }
                  if(name.includes('Workspace Scripts')){
                    return (
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>3 Script Categories</Text>
                        <View style={{gap:4}}>
                          <View style={{flexDirection:'row', alignItems:'center', gap:6}}><View style={{width:8, height:8, borderRadius:4, backgroundColor:t.muted}} /><Text style={{color:t.text, fontSize:11, fontWeight:'600' as const}}>Paseo []</Text><Text style={S.small}>daemon-supervised (none for ops)</Text></View>
                          <View style={{flexDirection:'row', alignItems:'center', gap:6}}><View style={{width:8, height:8, borderRadius:4, backgroundColor:t.accent}} /><Text style={{color:t.text, fontSize:11, fontWeight:'600' as const}}>Infra 6 .sh</Text><Text style={S.small}>docker/ollama/headroom</Text></View>
                          <View style={{flexDirection:'row', alignItems:'center', gap:6}}><View style={{width:8, height:8, borderRadius:4, backgroundColor:t.success}} /><Text style={{color:t.text, fontSize:11, fontWeight:'600' as const}}>Repo 13 files</Text><Text style={S.small}>scripts/* + .opencode/scripts</Text></View>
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
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Ports · systemctl ≠ down</Text>
                        <View style={{flexDirection:'row', flexWrap:'wrap', gap:4}}>
                          {ports.map(p=>(
                            <View key={p.port} style={{backgroundColor:t.surface2, borderWidth:1, borderColor:t.border, borderRadius:6, paddingHorizontal:6, paddingVertical:4, minWidth:62, alignItems:'center'}}>
                              <Text style={{color:t.text, fontSize:10, fontWeight:'700' as const}}>:{p.port}</Text>
                              <Text style={{color:t.muted, fontSize:9}}>{p.name}</Text>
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
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>6 Delegation Intents</Text>
                        <View style={{flexDirection:'row', flexWrap:'wrap', gap:4}}>
                          {intents.map(c=>(
                            <View key={c} style={{backgroundColor:t.surface2, borderWidth:1, borderColor:t.border, borderRadius:6, paddingHorizontal:6, paddingVertical:3}}><Text style={{color:t.text, fontSize:10}}>{c}</Text></View>
                          ))}
                        </View>
                        <View style={{flexDirection:'row', alignItems:'center', gap:2, marginTop:6}}>
                          <View style={[accentBox,{minWidth:52}]}><Text style={{color:t.text, fontSize:10, fontWeight:'700' as const}}>Intent</Text></View>
                          {arrow}
                          <View style={[accentBox,{borderColor:t.accent}]}><Text style={{color:t.accent, fontSize:10, fontWeight:'700' as const}}>Coordinator</Text></View>
                          {arrow}
                          <View style={[accentBox]}><Text style={{color:t.text, fontSize:10, fontWeight:'700' as const}}>Specialist</Text></View>
                        </View>
                      </View>
                    );
                  }
                  if(name.includes('Memory')){
                    return (
                      <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                        <Text style={[S.small,{fontWeight:'600', marginBottom:6}]}>Memory Hot + Cold</Text>
                        <View style={{flexDirection:'row', alignItems:'center', gap:2}}>
                          <View style={[accentBox,{backgroundColor:t.warn+'18', borderColor:t.warn+'40', flex:1}]}><Text style={{color:t.warn, fontSize:10, fontWeight:'700' as const}}>Hot</Text><Text style={{color:t.muted, fontSize:9}}>decision-log.json</Text></View>
                          {arrow}
                          <View style={[accentBox,{flex:1}]}><Text style={{color:t.text, fontSize:10, fontWeight:'700' as const}}>memory_recall</Text><Text style={{color:t.muted, fontSize:9}}>query + limit 5</Text></View>
                          {arrow}
                          <View style={[accentBox,{flex:1}]}><Text style={{color:t.text, fontSize:10, fontWeight:'700' as const}}>Cold</Text><Text style={{color:t.muted, fontSize:9}}>wiki/synthesis</Text></View>
                        </View>
                      </View>
                    );
                  }
                  return (
                    <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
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
                  <View style={{marginTop:12, borderTopWidth:1, borderTopColor:t.border, paddingTop:10}}>
                    <TouchableOpacity activeOpacity={0.7} onPress={()=>setShowProtocols(v=>!v)} style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor: showProtocols? t.surface2:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border}}>
                      <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                        <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Shield" size={14} color={t.accent} /></View>
                        <View style={{flex:1}}>
                          <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Protocols ({protocols.length})</Text>
                        </View>
                      </View>
                    </TouchableOpacity>
                    {showProtocols && (
                      <View style={{marginTop:8}}>
                        {order.filter(cat=>grouped[cat]).map(cat=>(
                          <View key={cat} style={{marginBottom:6}}>
                            <Text style={[S.small,{fontWeight:"700", color:t.accent, marginBottom:4, marginLeft:2}]}>{cat} · {grouped[cat].length}</Text>
                            {grouped[cat].map((p:any)=>{
                              const isExpanded = expandedProtocol===p.name;
                              return (
                                <TouchableOpacity key={p.name} activeOpacity={0.7} onPress={()=> setExpandedProtocol(isExpanded? null : p.name)} style={[S.card,{margin:0, marginBottom:8, padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: isExpanded? t.accent: t.border}]}>
                                  <View style={{padding:12, flexDirection:"row", justifyContent:"space-between", alignItems:"center"}}>
                                    <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                                      <View style={{width:28, height:28, borderRadius:14, backgroundColor: isExpanded? t.accent+'22':t.surface2, justifyContent:"center", alignItems:"center"}}>
                                        <Icon name={iconFor(p.name)} size={14} color={isExpanded? t.accent:t.muted} />
                                      </View>
                                      <View style={{flex:1}}>
                                        <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>{p.name}</Text>
                                        <Text style={S.small} numberOfLines={isExpanded? undefined:1}>{p.path} • {p.description.slice(0,62)}</Text>
                                      </View>
                                    </View>
                                  </View>
                                  {isExpanded && (
                                    <View style={{padding:12, paddingTop:0}}>
                                      <View style={{backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border}}>
                                        <Text style={[S.small,{fontWeight:"600", marginBottom:4}]}>Path</Text>
                                        <Text style={S.mono}>{p.path}</Text>
                                        <Text style={[S.small,{fontWeight:"600", marginTop:8, marginBottom:4}]}>Description</Text>
                                        <Text style={{color:t.text, fontSize:12, lineHeight:16}}>{p.description}</Text>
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
                          <View key={cat} style={{marginBottom:6}}>
                            <Text style={[S.small,{fontWeight:"700", color:t.accent, marginBottom:4}]}>{cat}</Text>
                            {grouped[cat].map((p:any)=>{
                              const isExpanded = expandedProtocol===p.name;
                              return (
                                <TouchableOpacity key={p.name} activeOpacity={0.7} onPress={()=> setExpandedProtocol(isExpanded? null : p.name)} style={[S.card,{margin:0, marginBottom:8, padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: isExpanded? t.accent: t.border}]}>
                                  <View style={{padding:12, flexDirection:"row", justifyContent:"space-between", alignItems:"center"}}>
                                    <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                                      <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.surface2, justifyContent:"center", alignItems:"center"}}><Icon name={iconFor(p.name)} size={14} color={t.muted} /></View>
                                      <View style={{flex:1}}><Text style={{color:t.text, fontWeight:"700", fontSize:13}}>{p.name}</Text><Text style={S.small} numberOfLines={1}>{p.path} • {p.description.slice(0,60)}</Text></View>
                                    </View>
                                  </View>
                                  {isExpanded && (
                                    <View style={{padding:12, paddingTop:0}}>
                                      <View style={{backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border}}>
                                        <Text style={S.mono}>{p.path}</Text>
                                        <Text style={{color:t.text, fontSize:12, lineHeight:16, marginTop:6}}>{p.description}</Text>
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
                  <View style={{flex:1, marginRight:8}}>
                    <View style={{flexDirection:"row", alignItems:"center", gap:6}}>
                      <Text style={S.label}>{s.name}</Text>
                      {s.port ? <Text style={[S.small,{backgroundColor:t.surface2, paddingHorizontal:5, paddingVertical:1, borderRadius:4}]}>:{s.port}</Text> : null}
                      {s.latencyMs!==undefined ? <Text style={[S.small,{color: s.latencyMs>800? t.warn:t.muted}]}>{s.latencyMs}ms</Text> : null}
                    </View>
                    <Text style={S.small} numberOfLines={isExpanded? undefined:1}>{s.details || s.status}</Text>
                    {!isExpanded && s.lastAccess ? <Text style={S.small}>last: {formatLastAccess(s.lastAccess, s.lastAccessRelative)}</Text> : null}
                    {s.uptime!==undefined && !isExpanded ? <Text style={S.small}>{(s.uptime/3600).toFixed(1)}h up • {s.memoryMb? s.memoryMb+"MB • ":""}{s.restartCount? `restarts ${s.restartCount}`:""}</Text> : null}
                    {isExpanded && <View style={{marginTop:6, gap:3}}>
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
                  <View style={{flexDirection:"row", alignItems:"center", gap:8}}>
                    <Badge status={s.status}/>
                    <TouchableOpacity onPress={(e:any)=>{ e.stopPropagation?.(); handleRestart(s.name); }} disabled={busy===s.name} style={[S.btn, {backgroundColor: busy===s.name? t.muted : t.accent, opacity: busy===s.name?0.6:1}]}>
                      <Text style={S.btnT}>{busy===s.name?"…":"Restart"}</Text>
                    </TouchableOpacity>
                  </View>
                </TouchableOpacity>
              );
            };
            return (<>
              <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Server" size={14} color={t.accent} /></View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Services {running}/{services.length} running{failed? ` • ${failed} failed`: ""}</Text>
                    <Text style={S.small}>{running} running • {services.length} total{failed? ` • ${failed} failed`:""}</Text>
                  </View>
                </View>
              </View>
              {services.length===0 ? <Text style={S.small}>Loading…</Text> : <>
                <Text style={[S.small,{fontWeight:"600", marginBottom:4, color:t.accent}]}>User Services</Text>
                {primary.map((s:any,i:number)=> renderRow(s, i===primary.length-1))}
                <TouchableOpacity onPress={()=>setShowPaseoStack(v=>!v)} style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", marginTop:12, paddingVertical:8, borderTopWidth:1, borderTopColor:t.border, paddingHorizontal:4}}>
                  <Text style={[S.small,{fontWeight:"600"}]}>Paseo Stack ({paseoStack.length}) • {paseoStack.filter((x:any)=>x.status==="running").length} running</Text>
                  <Text style={[S.small,{color:t.accent}]}>{showPaseoStack?"hide":"show"}</Text>
                </TouchableOpacity>
                {showPaseoStack && paseoStack.map((s:any,i:number)=> renderRow(s, i===paseoStack.length-1))}
              </>}
              {sysServices.length>0 && <View style={{marginTop:12, borderTopWidth:1, borderTopColor:t.border, paddingTop:8}}>
                <Text style={[S.small,{marginBottom:6}]}>System services ({sysServices.length})</Text>
                {sysServices.slice(0,8).map((s:any,i:number)=><View key={i} style={S.row}><View style={{flex:1}}><Text style={S.label}>{s.name}</Text><Text style={S.small} numberOfLines={1}>{s.description.slice(0,60)}</Text></View><Badge status={s.active==="active"? "running": s.active}/></View>)}
              </View>}
            </>);
          })()}
            </View>

              <View style={S.card}>
                <TouchableOpacity activeOpacity={0.7} onPress={()=>setShowContainers(v=>!v)} style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
                  <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                    <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Box" size={14} color={t.accent} /></View>
                    <View style={{flex:1}}>
                      <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Containers {containers.length ? `(${containers.length})` : ""}</Text>
                      <Text style={S.small}>{containers.length ? `${containers.filter((c:any)=>c.status==="running").length} running • ${containers.length} total` : "No containers"}</Text>
                    </View>
                  </View>
                </TouchableOpacity>
                {showContainers && (
                  containers.length===0 ? <Text style={[S.small,{marginTop:8}]}>No containers</Text> :
                    containers.map((c:any,i:number)=><View key={i} style={S.row}>
                      <View style={{flex:1}}><Text style={S.label}>{c.name}</Text><Text style={S.small}>{c.image.slice(0,50)} • {c.ports.join(", ")||"no ports"}</Text></View>
                      <View style={{flexDirection:"row", gap:6, alignItems:"center"}}><Badge status={c.status}/>
                        <TouchableOpacity onPress={()=>handleContainer(c.name,"restart")} disabled={busy===c.name+"restart"} style={[S.btn,{backgroundColor:t.accent}]}><Text style={S.btnT}>↻</Text></TouchableOpacity>
                        <TouchableOpacity onPress={()=>handleContainer(c.name, c.status==="running"?"stop":"start")} style={[S.btn,{backgroundColor: c.status==="running"? t.warn:t.success}]}><Text style={S.btnT}>{c.status==="running"?"Stop":"Start"}</Text></TouchableOpacity>
                      </View>
                    </View>)
                )}
              </View>
            </></View>) : null}
         </>}

        {tab==="brief" && <>
          <View style={S.card}>
            <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border}}>
              <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="BookOpen" size={14} color={t.accent} /></View>
                <View style={{flex:1}}>
                  <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Daily & Weekly Briefs</Text>
                  <Text style={S.small}>{brief? new Date(brief.updatedAt).toLocaleDateString() : "…"}</Text>
                </View>
              </View>
              <View style={{flexDirection:"row", alignItems:"center", gap:8}}>
                <TouchableOpacity onPress={()=>fetchBrief()} style={[S.btn,{backgroundColor:t.surface2, borderWidth:1, borderColor:t.border, paddingHorizontal:12}]}><Text style={[S.btnT,{color:t.text}]}>Refresh</Text></TouchableOpacity>

              </View>
            </View>
          </View>
          {brief ? <>
            {/* Morning Digest - mobile friendly */}
            <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedBrief(expandedBrief==="morning" ? null : "morning")} style={[S.card,{padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: expandedBrief==="morning"? t.accent: t.success}]}>
              <View style={{padding:10, flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, margin:8, marginBottom:0, borderRadius:8, borderWidth:1, borderColor:t.border}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.success+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Sun" size={14} color={t.success} /></View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Morning Digest</Text>
                    <Text style={S.small} numberOfLines={1}>{brief.morningDigest.split("\n")[1]?.slice(0,40) || "Last 24h runs • Service flags"}</Text>
                  </View>
                </View>

              </View>
              {expandedBrief==="morning" ? (
                <View style={{padding:12, paddingTop:0}}>
                  <View style={{backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border, maxHeight:360}}>
                    <ScrollView style={{maxHeight:340}}><Text style={[S.small,{color:t.text}]}>{brief.morningDigest}</Text></ScrollView>
                  </View>
                </View>
              ) : (
                <View style={{paddingHorizontal:12, paddingBottom:12}}>
                  <Text style={[S.small,{backgroundColor:t.bg, padding:8, borderRadius:6}]} numberOfLines={2}>{brief.morningDigest.split("\n").slice(2,5).join(" • ").slice(0,120)}</Text>
                </View>
              )}
            </TouchableOpacity>
            {/* Tech Briefings */}
            <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedBrief(expandedBrief==="tech" ? null : "tech")} style={[S.card,{padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: expandedBrief==="tech"? t.accent: t.accent}]}>
              <View style={{padding:10, flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, margin:8, marginBottom:0, borderRadius:8, borderWidth:1, borderColor:t.border}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Lightbulb" size={14} color={t.accent} /></View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Tech Briefings</Text>
                    <Text style={S.small} numberOfLines={1}>Latest AI & tooling • 2026-08-14</Text>
                  </View>
                </View>

              </View>
              {expandedBrief==="tech" ? (
                <View style={{padding:12, paddingTop:0}}>
                  <View style={{backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border, maxHeight:360}}>
                    <ScrollView style={{maxHeight:340}}><Text style={[S.small,{color:t.text}]}>{brief.techBrief.slice(0,5000)}</Text></ScrollView>
                  </View>
                </View>
              ) : (
                <View style={{paddingHorizontal:12, paddingBottom:12}}>
                  <Text style={[S.small,{backgroundColor:t.bg, padding:8, borderRadius:6}]} numberOfLines={2}>{brief.techBrief.split("\n").filter((l:string)=>l.startsWith("###")||l.startsWith("1.")).slice(0,2).join(" • ").slice(0,120) || "Meta Muse Glimmer • ComfyUI v0.31"}</Text>
                </View>
              )}
            </TouchableOpacity>
            {/* Weekly Brief */}
            <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedBrief(expandedBrief==="weekly" ? null : "weekly")} style={[S.card,{padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: expandedBrief==="weekly"? t.accent: t.accent}]}>
              <View style={{padding:10, flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, margin:8, marginBottom:0, borderRadius:8, borderWidth:1, borderColor:t.border}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Calendar" size={14} color={t.accent} /></View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Weekly Brief</Text>
                    <Text style={S.small} numberOfLines={1}>Friday proof • 7 systems • {new Date().toLocaleDateString()}</Text>
                  </View>
                </View>

              </View>
              {expandedBrief==="weekly" ? (
                <View style={{padding:12, paddingTop:0}}>
                  <View style={{backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border, maxHeight:400}}>
                    <ScrollView style={{maxHeight:380}}><Text style={[S.small,{color:t.text}]}>{brief.weeklyBrief || "No weekly brief yet"}</Text></ScrollView>
                  </View>
                </View>
              ) : (
                <View style={{paddingHorizontal:12, paddingBottom:12}}>
                  <Text style={[S.small,{backgroundColor:t.bg, padding:8, borderRadius:6}]} numberOfLines={2}>{(brief.weeklyBrief||"").split("\n").slice(2,4).join(" • ").slice(0,120) || "All systems checked • OpenViking held • 260 pages"}</Text>
                </View>
              )}
            </TouchableOpacity>
            {/* Available briefs —  (like Services protocol) */}
            {brief?.availableBriefs?.length ? (
              <View style={S.card}>
                <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
                  <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                    <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Files" size={14} color={t.accent} /></View>
                    <View style={{flex:1}}>
                      <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>More Briefs ({brief.availableBriefs.length})</Text>
                      <Text style={S.small}>{selectedBriefName || ""}</Text>
                    </View>
                  </View>

                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}} contentContainerStyle={{flexDirection:"row", gap:6}}>
                  <TouchableOpacity onPress={()=>{ setSelectedBriefName(null); setExpandedMoreBrief(null); }} style={[S.chip,{backgroundColor: !selectedBriefName? t.accent:t.surface, borderColor: !selectedBriefName? t.accent:t.border}]}><Text style={[S.small,{color: !selectedBriefName?"white":t.muted}]}>Default 3</Text></TouchableOpacity>
                  {brief.availableBriefs.map((b:any)=><TouchableOpacity key={b.id} onPress={()=>{ setSelectedBriefName(b.id); fetchBrief(b.id); }} style={[S.chip,{backgroundColor: selectedBriefName===b.id? t.accent:t.surface, borderColor: selectedBriefName===b.id? t.accent:t.border}]}><Text style={[S.small,{color: selectedBriefName===b.id?"white":t.muted}]}>{b.name.slice(0,18)}</Text></TouchableOpacity>)}
                </ScrollView>
                {brief.selectedBrief ? (
                  <TouchableOpacity activeOpacity={0.7} onPress={()=> setExpandedMoreBrief(expandedMoreBrief===brief.selectedBrief.id ? null : brief.selectedBrief.id)} style={[S.card,{margin:0, padding:0, overflow:"hidden", borderLeftWidth:4, borderLeftColor: expandedMoreBrief===brief.selectedBrief.id? t.accent:t.border}]}>
                    <View style={{padding:12, flexDirection:"row", justifyContent:"space-between", alignItems:"center"}}>
                      <View style={{flex:1}}>
                        <Text style={{color:t.text, fontWeight:"700", fontSize:14}}>{brief.selectedBrief.name}</Text>
                        <Text style={S.small} numberOfLines={1}>{brief.selectedBrief.modified? new Date(brief.selectedBrief.modified).toLocaleDateString():""} • {brief.selectedBrief.content.slice(0,60).replace(/\n/g," ").slice(0,60)}</Text>
                      </View>
                      <Text style={{color:t.accent, fontWeight:"600", fontSize:12}}>{expandedMoreBrief===brief.selectedBrief.id?"−":"+"}</Text>
                    </View>
                    {expandedMoreBrief===brief.selectedBrief.id && (
                      <View style={{padding:12, paddingTop:0}}>
                        <View style={{backgroundColor:t.bg, borderRadius:8, padding:10, borderWidth:1, borderColor:t.border, maxHeight:400}}>
                          <ScrollView style={{maxHeight:380}}><Text style={[S.small,{color:t.text}]}>{brief.selectedBrief.content}</Text></ScrollView>
                        </View>
                      </View>
                    )}
                  </TouchableOpacity>
                ) : selectedBriefName ? <Text style={S.small}>Loading {selectedBriefName}…</Text> : null}
                {/* availableBriefs collapsed cards */}
                {!brief.selectedBrief && brief.availableBriefs.slice(0,6).map((b:any)=>{
                  const isExpanded = expandedMoreBrief===b.id;
                  return (
                    <TouchableOpacity key={b.id+"_card"} activeOpacity={0.7} onPress={()=>{ setSelectedBriefName(b.id); fetchBrief(b.id); }} style={[S.card,{margin:0, marginTop:8, padding:0, overflow:"hidden", borderLeftWidth:3, borderLeftColor: t.muted}]}>
                      <View style={{padding:10, flexDirection:"row", justifyContent:"space-between", alignItems:"center"}}>
                        <View style={{flex:1}}>
                          <Text style={{color:t.text, fontWeight:"600", fontSize:13}}>{b.name}</Text>
                          <Text style={S.small} numberOfLines={1}>{b.preview?.slice(0,80) || b.path.slice(0,40)}</Text>
                        </View>
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}
          </> : <View style={S.card}><Text style={S.small}>Loading…</Text></View>}
        </>}
        {tab==="tasks" && <>
          <View style={S.card}>
            <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border}}>
              <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="CheckSquare" size={14} color={t.accent} /></View>
                <View style={{flex:1}}>
                  <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Tasks {tasks.length? `• ${tasks.length} pending`:""}</Text>
                  <Text style={S.small}>search + project chips below</Text>
                </View>
              </View>

            </View>
          </View>
          {/* Stats header — counters */}
          {(()=>{
            const overdue = tasks.filter((x:any)=> x.due && new Date(x.due) < new Date()).length;
            const high = tasks.filter((x:any)=> x.priority==="H").length;
            const today = tasks.filter((x:any)=> x.due && new Date(x.due).toDateString()===new Date().toDateString()).length;
            const isPendingActive = !taskPriorityFilter && !taskDueFilter && !taskProjectFilter && !taskSearch;
            return (
              <View style={{flexDirection:"row", gap:8, margin:10, marginBottom:4}}>
                <TouchableOpacity onPress={()=>{ setTaskPriorityFilter(null); setTaskDueFilter(null); setTaskProjectFilter(null); setTaskSearch(""); setTaskFilter("pending"); }} style={[S.card,{flex:1, alignItems:"center", margin:0, borderLeftWidth:3, borderLeftColor:t.accent, borderWidth: isPendingActive?1:0, borderColor: isPendingActive? t.accent: "transparent"}]}><Text style={{color:t.accent, fontWeight:"800", fontSize:18}}>{tasks.length}</Text><Text style={S.small}>pending</Text><Text style={[S.small,{fontSize:9, marginTop:2}]}>{isPendingActive?"✓":""}</Text></TouchableOpacity>
                <TouchableOpacity onPress={()=>{ const next = taskPriorityFilter==="H"? null:"H"; setTaskPriorityFilter(next); setTaskDueFilter(null); }} style={[S.card,{flex:1, alignItems:"center", margin:0, borderLeftWidth:3, borderLeftColor: high? t.error:t.surface2, borderWidth: taskPriorityFilter==="H"?1:0, borderColor: taskPriorityFilter==="H"? t.error:"transparent"}]}><Text style={{color: high? t.error:t.muted, fontWeight:"800", fontSize:18}}>{high}</Text><Text style={S.small}>high</Text><Text style={[S.small,{fontSize:9, marginTop:2, color: taskPriorityFilter==="H"? t.error:t.muted}]}>{taskPriorityFilter==="H"?"✓ filtered":""}</Text></TouchableOpacity>
                <TouchableOpacity onPress={()=>{ const next = taskDueFilter==="overdue"? null: overdue? "overdue":"today"; setTaskDueFilter(next); setTaskPriorityFilter(null); }} style={[S.card,{flex:1, alignItems:"center", margin:0, borderLeftWidth:3, borderLeftColor: overdue? t.error: today? t.warn:t.success, borderWidth: taskDueFilter?1:0, borderColor: taskDueFilter? (overdue? t.error:t.warn):"transparent"}]}><Text style={{color: overdue? t.error: today? t.warn:t.success, fontWeight:"800", fontSize:18}}>{overdue || today || 0}</Text><Text style={S.small}>{overdue?"overdue":"today"}</Text><Text style={[S.small,{fontSize:9, marginTop:2, color: taskDueFilter? (overdue? t.error:t.warn):t.muted}]}>{taskDueFilter?"✓ filtered":""+(overdue?"overdue":"today")}</Text></TouchableOpacity>
              </View>
            );
          })()}
          {/* Search + filters */}
          <View style={S.card}>
            <TextInput value={taskSearch} onChangeText={setTaskSearch} placeholder="Search tasks..." placeholderTextColor={t.muted} style={{backgroundColor:t.bg, color:t.text, borderRadius:8, paddingHorizontal:12, paddingVertical:10, borderWidth:1, borderColor:t.border, fontSize:14}} />
            <View style={{flexDirection:"row", marginTop:8, alignItems:"center"}}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{flex:1}} contentContainerStyle={{flexDirection:"row", gap:6}}>
                <TouchableOpacity onPress={()=>setTaskProjectFilter(null)} style={[S.chip,{backgroundColor: !taskProjectFilter? t.accent:t.surface, borderColor: !taskProjectFilter? t.accent:t.border}]}><Text style={[S.small,{color: !taskProjectFilter?"white":t.muted}]}>All projects</Text></TouchableOpacity>
                {Array.from(new Set(tasks.map((x:any)=>x.project).filter(Boolean))).slice(0,6).map((proj:any)=><TouchableOpacity key={proj} onPress={()=>setTaskProjectFilter(taskProjectFilter===proj? null: proj)} style={[S.chip,{backgroundColor: taskProjectFilter===proj? t.accent:t.surface, borderColor: taskProjectFilter===proj? t.accent:t.border}]}><Text style={[S.small,{color: taskProjectFilter===proj?"white":t.muted}]}>{proj}</Text></TouchableOpacity>)}
              </ScrollView>
              <View style={{flexDirection:"row", marginLeft:8}}>
                <TouchableOpacity onPress={()=>setTaskFilter("pending")} style={[S.btn,{backgroundColor: taskFilter==="pending"? t.accent:t.surface, borderWidth:1, borderColor:t.border, marginRight:4, paddingHorizontal:8}]}><Text style={[S.small,{color: taskFilter==="pending"?"white":t.muted}]}>pending</Text></TouchableOpacity>
                <TouchableOpacity onPress={()=>setTaskFilter("all")} style={[S.btn,{backgroundColor: taskFilter==="all"? t.accent:t.surface, borderWidth:1, borderColor:t.border, paddingHorizontal:8}]}><Text style={[S.small,{color: taskFilter==="all"?"white":t.muted}]}>all</Text></TouchableOpacity>
              </View>
            </View>
          </View>
          {/* Quick add — use S.card canonical padding */}
          <View style={S.card}>
            <Text style={[S.small,{marginBottom:6, fontWeight:"600"}]}>Quick add</Text>
            <TextInput value={newTaskDesc} onChangeText={setNewTaskDesc} placeholder="New task description..." placeholderTextColor={t.muted} style={{backgroundColor:t.bg, color:t.text, borderRadius:8, paddingHorizontal:12, paddingVertical:10, borderWidth:1, borderColor:t.border, fontSize:14}} />
            <View style={{flexDirection:"row", gap:6, marginTop:8, alignItems:"center"}}>
              <TextInput value={newTaskProject} onChangeText={setNewTaskProject} placeholder="project" placeholderTextColor={t.muted} style={{flex:1, backgroundColor:t.bg, color:t.text, borderRadius:8, paddingHorizontal:10, paddingVertical:8, borderWidth:1, borderColor:t.border, fontSize:12}} />
              <View style={{flexDirection:"row", gap:4}}>
                {(["H","M","L"] as const).map(p=><TouchableOpacity key={p} onPress={()=>setNewTaskPriority(newTaskPriority===p? "":p)} style={[S.btn,{backgroundColor: newTaskPriority===p? (p==="H"?t.error:p==="M"?t.warn:t.accent):t.surface, borderWidth:1, borderColor:t.border}]}><Text style={[S.btnT,{color: newTaskPriority===p?"white":t.muted}]}>{p}</Text></TouchableOpacity>)}
              </View>
              <TouchableOpacity onPress={handleAdd} disabled={!newTaskDesc.trim()||busy==="add"} style={[S.btn,{backgroundColor: !newTaskDesc.trim()? t.muted:t.success, paddingHorizontal:16, minHeight:36}]}><Text style={S.btnT}>{busy==="add"?"…":"Add"}</Text></TouchableOpacity>
            </View>
          </View>
          {/* Task list - mobile friendly cards — unify compact full-width via S.card margins */}
          <View style={{marginHorizontal: layout.compact?0:10}}>
            {(()=>{
              let filtered = tasks;
              if(taskSearch) filtered = filtered.filter((x:any)=> x.description.toLowerCase().includes(taskSearch.toLowerCase()) || (x.project||"").toLowerCase().includes(taskSearch.toLowerCase()));
              if(taskProjectFilter) filtered = filtered.filter((x:any)=> x.project===taskProjectFilter);
              if(taskPriorityFilter) filtered = filtered.filter((x:any)=> x.priority===taskPriorityFilter);
              if(taskDueFilter==="overdue") filtered = filtered.filter((x:any)=> x.due && new Date(x.due) < new Date());
              else if(taskDueFilter==="today") filtered = filtered.filter((x:any)=> x.due && new Date(x.due).toDateString()===new Date().toDateString());
              if(filtered.length===0) return <View style={S.card}><Text style={S.small}>No tasks</Text></View>;
              return filtered.slice(0,20).map((task:any,i:number)=>{
                const isOverdue = task.due && new Date(task.due) < new Date();
                const isToday = task.due && new Date(task.due).toDateString()===new Date().toDateString();
                const priorityColor = task.priority==="H"? t.error : task.priority==="M"? t.warn : task.priority==="L"? t.accent : "transparent";
                const dueColor = isOverdue? t.error : isToday? t.warn : t.muted;
                const isExpanded = expandedTask===task.uuid;
              return (
                  <TouchableOpacity key={task.uuid||i} activeOpacity={0.7} onPress={()=> setExpandedTask(isExpanded? null : task.uuid)} style={[S.card,{margin:0, marginBottom:8, padding:0, overflow:"hidden", flexDirection:"row", borderWidth: isExpanded?1:0, borderColor: isExpanded? t.accent:"transparent"}]}>
                    <View style={{width:4, backgroundColor: priorityColor}} />
                    <View style={{flex:1, padding:12}}>
                      <View style={{flexDirection:"row", justifyContent:"space-between", gap:8}}>
                        <Text style={[S.label,{fontWeight:"600" as const, flex:1}]} numberOfLines={isExpanded? undefined : 2}>{task.description}</Text>
                        <TouchableOpacity onPress={(e:any)=>{ e.stopPropagation?.(); handleDone(task.uuid); }} disabled={busy===task.uuid} style={[S.btn,{backgroundColor: busy===task.uuid? t.muted:t.success, minWidth:56, minHeight:36}]}><Text style={S.btnT}>{busy===task.uuid?"…":"Done"}</Text></TouchableOpacity>
                      </View>
                      <View style={{flexDirection:"row", flexWrap:"wrap", gap:6, marginTop:8, alignItems:"center"}}>
                        {task.project && <View style={[S.chip,{backgroundColor:t.accent+"22", borderColor:t.accent+"44"}]}><Text style={[S.small,{color:t.accent, fontWeight:"600" as const}]}>{task.project}</Text></View>}
                        {task.priority && <View style={[S.chip,{backgroundColor: priorityColor+"22", borderColor: priorityColor+"44"}]}><Text style={[S.small,{color:priorityColor, fontWeight:"700" as const}]}>P:{task.priority}</Text></View>}
                        {task.tags?.slice(0,2).map((tag:string)=><View key={tag} style={[S.chip,{backgroundColor:t.surface2, borderColor:t.border}]}><Text style={[S.small,{color:t.muted}]}>#{tag}</Text></View>)}
                        {task.urgency!==undefined && <Text style={[S.small,{marginLeft:2}]}>↯ {task.urgency.toFixed(1)}</Text>}
                      </View>
                      {(task.due || task.status) && <View style={{flexDirection:"row", justifyContent:"space-between", marginTop:8, alignItems:"center"}}>
                        <View style={{flexDirection:"row", alignItems:"center", gap:4}}>
                          <Text style={[S.small,{color: dueColor, fontWeight: isOverdue||isToday?"700":"400"}]}>{task.due? (isOverdue?"⚠ Overdue "+task.due.slice(0,10): isToday?"● Today "+task.due.slice(0,10): "○ "+task.due.slice(0,10)) : ""}</Text>
                        </View>
                        <Text style={[S.small,{backgroundColor: t.surface2, paddingHorizontal:6, paddingVertical:2, borderRadius:4}]}>{task.status}</Text>
                      </View>}
                      {isExpanded && (
                        <View style={{marginTop:8, paddingTop:8, borderTopWidth:1, borderTopColor:t.border+"40"}}>
                          {task.annotations?.length ? <View style={{marginBottom:6}}>{task.annotations.slice(0,3).map((a:any,idx:number)=><Text key={idx} style={[S.small,{marginBottom:2}]}>• {a.description}</Text>)}</View> : null}
                          <View style={{flexDirection:"row", flexWrap:"wrap", gap:6}}>
                            <Text style={[S.small,{backgroundColor:t.bg, paddingHorizontal:6, paddingVertical:2, borderRadius:4}]}>id {task.id}</Text>
                            <Text style={[S.small,{backgroundColor:t.bg, paddingHorizontal:6, paddingVertical:2, borderRadius:4}]}>{task.uuid.slice(0,8)}</Text>
                            {task.due && <Text style={[S.small,{backgroundColor: dueColor+"22", paddingHorizontal:6, paddingVertical:2, borderRadius:4, color: dueColor}]}>due {new Date(task.due).toLocaleString()}</Text>}
                            {task.entry && <Text style={S.small}>created {new Date(task.entry).toLocaleDateString()}</Text>}
                          </View>

                        </View>
                      )}
                    </View>
                  </TouchableOpacity>
                );
              });
            })()}
          </View>
        </>}

        {tab==="programs" && <>
          <View style={S.card}>
            <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
              <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="FolderKanban" size={14} color={t.accent} /></View>
                <View style={{flex:1}}>
                  <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Programs {programs.length? `(${programs.length})`:""}</Text>
                  <Text style={S.small}>{programs.length} programs • progress bars</Text>
                </View>
              </View>

            </View>
            {programs.length===0 ? <Text style={S.small}>No programs</Text> :
              programs.slice(0,12).map((prog:any,i:number)=>{
                const pct = prog.progress;
                const barColor = pct>=80? t.success : pct>=40? t.warn : t.accent;
                return (
                  <TouchableOpacity key={prog.name||i} onPress={()=>{ setTaskProjectFilter(prog.name); setTab("tasks"); }} style={[S.card,{margin:0, marginBottom:8, borderLeftWidth:3, borderLeftColor: barColor}]}>
                    <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center"}}>
                      <Text style={S.label}>{prog.name}</Text>
                      <View style={[S.badge,{backgroundColor: prog.pending? t.warn:t.success}]}><Text style={S.badgeT}>{prog.pending} pending</Text></View>
                    </View>
                    {prog.path ? <Text style={[S.small,{marginTop:2}]} numberOfLines={1}>{prog.path}</Text> : null}
                    <View style={{flexDirection:"row", justifyContent:"space-between", marginTop:6}}>
                      <Text style={S.small}>{prog.total} tasks • {prog.completed} done • {pct}%</Text>
                      <Text style={S.small}>{prog.workspaces} ws • {prog.agents.running}/{prog.agents.total} agents</Text>
                    </View>
                    <View style={{height:6, backgroundColor:t.bg, borderRadius:3, marginTop:8, overflow:"hidden"}}>
                      <View style={{height:6, width: `${pct}%`, backgroundColor: barColor, borderRadius:3}} />
                    </View>
                    <View style={{flexDirection:"row", justifyContent:"space-between", marginTop:4}}>
                      <Text style={[S.small,{fontSize:10}]}>{pct===100?"✓ Complete": pct>0? `${pct}% done`:"No tasks yet"}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
          </View>
        </>}
        {tab==="autopilot" && <>
          {autopilot ? <>
            <View style={S.card}>
              <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Bot" size={14} color={t.accent} /></View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Autopilot — line {autopilot.committed_line}</Text>
                    <Text style={S.small}>updated {new Date(autopilot.updatedAt).toLocaleTimeString()}</Text>
                  </View>
                </View>

              </View>
              <View style={{flexDirection:"row", gap:8}}>
                <TouchableOpacity onPress={()=> setAutopilotFilter(autopilotFilter==="IN_PROGRESS"? null:"IN_PROGRESS")} style={[S.card,{flex:1, alignItems:"center", margin:0, borderLeftWidth:3, borderLeftColor:t.accent, borderWidth: autopilotFilter==="IN_PROGRESS"?1:0, borderColor: t.accent}]}><Text style={{color:t.accent, fontWeight:"800", fontSize:18}}>{autopilot.states["IN_PROGRESS"]||0}</Text><Text style={S.small}>in progress</Text><Text style={[S.small,{fontSize:9, color: autopilotFilter==="IN_PROGRESS"?t.accent:t.muted}]}>{autopilotFilter==="IN_PROGRESS"?"✓":""}</Text></TouchableOpacity>
                <TouchableOpacity onPress={()=> setAutopilotFilter(autopilotFilter==="BLOCKED"? null:"BLOCKED")} style={[S.card,{flex:1, alignItems:"center", margin:0, borderLeftWidth:3, borderLeftColor:t.error, borderWidth: autopilotFilter==="BLOCKED"?1:0, borderColor: t.error}]}><Text style={{color:t.error, fontWeight:"800", fontSize:18}}>{autopilot.states["BLOCKED"]||0}</Text><Text style={S.small}>blocked</Text><Text style={[S.small,{fontSize:9, color: autopilotFilter==="BLOCKED"?t.error:t.muted}]}>{autopilotFilter==="BLOCKED"?"✓":""}</Text></TouchableOpacity>
                <TouchableOpacity onPress={()=> setAutopilotFilter(autopilotFilter==="NEEDS_CONFIRM"? null:"NEEDS_CONFIRM")} style={[S.card,{flex:1, alignItems:"center", margin:0, borderLeftWidth:3, borderLeftColor:t.warn, borderWidth: autopilotFilter==="NEEDS_CONFIRM"?1:0, borderColor: t.warn}]}><Text style={{color:t.warn, fontWeight:"800", fontSize:18}}>{autopilot.states["NEEDS_CONFIRM"]||autopilot.needHuman||0}</Text><Text style={S.small}>need-human</Text><Text style={[S.small,{fontSize:9, color: autopilotFilter==="NEEDS_CONFIRM"?t.warn:t.muted}]}>{autopilotFilter==="NEEDS_CONFIRM"?"✓":""}</Text></TouchableOpacity>
              </View>
              <View style={{flexDirection:"row", gap:8, marginTop:8}}>
                <View style={[S.card,{flex:1, alignItems:"center", margin:0}]}><Text style={{color:t.muted, fontWeight:"700"}}>{autopilot.states["DONE"]||0} done</Text><Text style={S.small}>{autopilot.states["DRY_DISPATCHED"]||0} dry • {autopilot.blockedAlerts} alerts</Text></View>
                <View style={[S.card,{flex:1, alignItems:"center", margin:0}]}><Text style={{color:t.text, fontWeight:"700"}}>Line {autopilot.committed_line}</Text><Text style={S.small}>{Object.keys(autopilot.states).length} states</Text></View>
              </View>
            </View>
            <View style={S.card}>
              <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="ListTree" size={14} color={t.accent} /></View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Tasks by status</Text>
                    <Text style={S.small}>distribution • bar = share</Text>
                  </View>
                </View>

              </View>
              {Object.entries(autopilot.states).map(([st,count]:any)=><View key={st} style={S.row}><Text style={S.label}>{st}</Text><View style={{flexDirection:"row", gap:6, alignItems:"center"}}><View style={{width:60, height:6, backgroundColor:t.bg, borderRadius:3, overflow:"hidden"}}><View style={{width: `${Math.min(100, (count/(autopilot.tasks.length||1))*100)}%`, height:6, backgroundColor: st==="BLOCKED"?t.error: st==="IN_PROGRESS"?t.success: t.muted}} /></View><Text style={S.value}>{String(count)}</Text></View></View>)}
            </View>
            <View style={S.card}>
              <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="ClipboardList" size={14} color={t.accent} /></View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Top tasks ({autopilotFilter? autopilot.tasks.filter((x:any)=> x.status===autopilotFilter).length : autopilot.tasks.length}{autopilotFilter? ` / ${autopilotFilter}`:""})</Text>
                    <Text style={S.small}>{autopilot.tasks.length} total</Text>
                  </View>
                </View>
                <View style={{flexDirection:"row", alignItems:"center", gap:8}}>
                  {autopilotFilter && <TouchableOpacity onPress={()=> setAutopilotFilter(null)} style={[S.btn,{backgroundColor:t.surface2, borderWidth:1, borderColor:t.border, paddingHorizontal:8}]}><Text style={[S.small,{color:t.muted}]}>Clear</Text></TouchableOpacity>}

                </View>
              </View>
              {(()=>{
                let filtered = autopilot.tasks;
                if(autopilotFilter) filtered = filtered.filter((x:any)=> x.status===autopilotFilter);
                if(filtered.length===0) return <Text style={S.small}>No tasks for {autopilotFilter} — </Text>;
                return filtered.slice(0,12).map((task:any,i:number)=>{
                  const col = task.status==="BLOCKED"? t.error : task.status==="IN_PROGRESS"? t.success : task.status==="DONE"? t.muted : t.warn;
                  return (
                    <TouchableOpacity key={task.key||i} onPress={()=> { setTaskProjectFilter(null); setTab("tasks"); }} style={[S.row,{flexDirection:"column", alignItems:"stretch", gap:4, backgroundColor: autopilotFilter===task.status? t.surface2: "transparent", borderRadius:6, padding:4, marginBottom:4}]}>
                      <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center"}}>
                        <Text style={[S.label,{flex:1, fontWeight:"600"}]} numberOfLines={1}>{task.key} • {task.desc.slice(0,50)}</Text>
                        <View style={[S.badge,{backgroundColor: col}]}><Text style={S.badgeT}>{task.status}</Text></View>
                      </View>
                      <View style={{flexDirection:"row", justifyContent:"space-between"}}>
                        <Text style={S.small}>attempts {task.attempts||0} • dispatches {task.dispatches||0} {task.stuck?"• ⚠ stuck":""}</Text>
                        <Text style={S.small}>{task.since? new Date(task.since*1000).toLocaleDateString():""}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                });
              })()}
            </View>
            <View style={S.card}>
              <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="ScrollText" size={14} color={t.accent} /></View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Journal tail (20)</Text>
                    <Text style={S.small}>recent events • blocked alerts {autopilot.blockedAlerts}</Text>
                  </View>
                </View>

              </View>
              {autopilot.journalTail.slice(-12).map((j:any,i:number)=><View key={i} style={{borderLeftWidth:2, borderLeftColor: j.event.includes("BLOCKED")?t.error: j.event.includes("DONE")?t.success:t.border, paddingLeft:6, marginBottom:5}}><Text style={S.mono} numberOfLines={1}>{j.ts.slice(11,19)} {j.event} {j.line?`line ${j.line}`:""} {j.task_id? `#${j.task_id.slice(0,6)}`:""}</Text></View>)}
              <Text style={S.small}>Blocked alerts: {autopilot.blockedAlerts}</Text>
            </View>
          </> : <View style={S.card}><Text style={S.small}>Loading…</Text></View>}
        </>}

        {tab==="worktree" && <>
          {worktreeMap ? <>
            {/* Summary tiles */}
            <View style={S.card}>
              <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
                <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
                  <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="GitBranch" size={14} color={t.accent} /></View>
                  <View style={{flex:1}}>
                    <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Worktree & Workspace Map</Text>
                    <Text style={S.small} numberOfLines={1}>{worktreeMap.summary.projects} projects • {worktreeMap.summary.workspaces} workspaces • {worktreeMap.summary.worktrees_active} active worktrees • {worktreeMap.summary.coordinators} coordinators • live</Text>
                  </View>
                </View>
                <TouchableOpacity onPress={fetchWorktreeMap} style={[S.btn,{backgroundColor:t.surface2, borderWidth:1, borderColor:t.border}]}><Text style={[S.small,{color:t.muted}]}>↻</Text></TouchableOpacity>
              </View>
              <Text style={[S.small,{marginBottom:6}]}>Generated {new Date(worktreeMap.generatedAt).toLocaleString()} • {worktreeMap.summary.agents_total} agents ({worktreeMap.summary.agents_running} running) • {worktreeMap.summary.schedules_active}/{worktreeMap.summary.schedules_total} schedules</Text>
              <View style={{flexDirection:"row", gap:8, flexWrap:"wrap"}}>
                <View style={{flex:1, minWidth:80, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                  <Text style={{color:t.text, fontWeight:"800", fontSize:16}}>{worktreeMap.summary.projects}</Text><Text style={S.small}>projects</Text>
                  <Text style={[S.small,{fontSize:10}]}>{worktreeMap.projects.filter((p:any)=>p.kind==="git").length} git • {worktreeMap.projects.filter((p:any)=>p.kind!=="git").length} non-git</Text>
                </View>
                <View style={{flex:1, minWidth:80, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                  <Text style={{color:t.text, fontWeight:"800", fontSize:16}}>{worktreeMap.summary.workspaces}</Text><Text style={S.small}>workspaces</Text>
                  <Text style={[S.small,{fontSize:10}]}>{worktreeMap.workspaces.filter((w:any)=>w.isolation==="worktree").length} wt • {worktreeMap.workspaces.filter((w:any)=>w.isolation==="local").length} local</Text>
                </View>
                <View style={{flex:1, minWidth:80, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                  <Text style={{color:t.text, fontWeight:"800", fontSize:16}}>{worktreeMap.summary.worktrees_active}</Text><Text style={S.small}>worktrees</Text>
                  <Text style={[S.small,{fontSize:10}]}>{worktreeMap.summary.worktree_dirs_total} dirs • {worktreeMap.summary.orphan_dirs} orphan</Text>
                </View>
              </View>
              <View style={{flexDirection:"row", gap:8, marginTop:8}}>
                <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                  <Text style={{color:t.text, fontWeight:"800", fontSize:14}}>{worktreeMap.summary.coordinators}</Text><Text style={S.small}>coordinators</Text><Text style={[S.small,{fontSize:10}]}>v{worktreeMap.coordinatorRegistry?.version||"?"} pool 15 LRU</Text>
                </View>
                <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                  <Text style={{color:t.text, fontWeight:"800", fontSize:14}}>{worktreeMap.summary.agents_total}</Text><Text style={S.small}>agents</Text><Text style={[S.small,{fontSize:10}]}>{worktreeMap.summary.agents_running} running</Text>
                </View>
                <View style={{flex:1, backgroundColor:t.bg, borderRadius:8, padding:8, alignItems:"center", borderWidth:1, borderColor:t.border}}>
                  <Text style={{color:t.text, fontWeight:"800", fontSize:14}}>{worktreeMap.summary.schedules_active}/{worktreeMap.summary.schedules_total}</Text><Text style={S.small}>schedules</Text>
                </View>
              </View>
              <View style={{marginTop:8, backgroundColor:t.bg, borderRadius:8, padding:8, borderWidth:1, borderColor:t.border}}>
                <Text style={[S.small,{fontWeight:"600"}]}>Quick legend</Text>
                <Text style={S.mono}>worktree = git worktree (branch+HEAD) • local = plain dir • orphan = dir without git worktree • coordinator = mini-CEO owning worktree</Text>
              </View>
            </View>

            {/* Sub-tabs */}
            <View style={[S.card,{padding:8}]}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{flexDirection:"row", gap:6}}>
                {(["workspaces","worktrees","projects","coordinators","agents"] as const).map(k=>(
                  <TouchableOpacity key={k} onPress={()=>setWtTab(k)} style={[S.chip,{backgroundColor: wtTab===k? t.accent:t.surface, borderColor: wtTab===k? t.accent:t.border, paddingHorizontal:12}]}>
                    <Text style={[S.small,{color: wtTab===k?"white":t.muted, fontWeight: wtTab===k?"700":"400"}]}>{k} {k==="workspaces"? `(${worktreeMap.workspaces.length})`: k==="worktrees"? `(${worktreeMap.worktrees.length})`: k==="projects"? `(${worktreeMap.projects.length})`: k==="coordinators"? `(${worktreeMap.summary.coordinators})`: `(${worktreeMap.summary.agents_total})`}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              {(wtTab==="workspaces") && (
                <View style={{flexDirection:"row", gap:6, marginTop:8, flexWrap:"wrap"}}>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{flexDirection:"row", gap:6}}>
                    <TouchableOpacity onPress={()=>setWtProjectFilter(null)} style={[S.chip,{backgroundColor: !wtProjectFilter? t.accent+"22":t.surface, borderColor: !wtProjectFilter? t.accent:t.border}]}><Text style={[S.small,{color: !wtProjectFilter? t.accent:t.muted}]}>All projects</Text></TouchableOpacity>
                    {Array.from(new Set(worktreeMap.workspaces.map((w:any)=>w.project).filter(Boolean))).slice(0,8).map((proj:any)=>(
                      <TouchableOpacity key={proj} onPress={()=>setWtProjectFilter(wtProjectFilter===proj? null: proj)} style={[S.chip,{backgroundColor: wtProjectFilter===proj? t.accent:t.surface, borderColor: wtProjectFilter===proj? t.accent:t.border}]}><Text style={[S.small,{color: wtProjectFilter===proj? "white":t.muted}]}>{String(proj).slice(0,16)}</Text></TouchableOpacity>
                    ))}
                  </ScrollView>
                  <View style={{flexDirection:"row", gap:4}}>
                    <TouchableOpacity onPress={()=>setWtIsolationFilter(wtIsolationFilter==="worktree"? null:"worktree")} style={[S.btn,{backgroundColor: wtIsolationFilter==="worktree"? t.accent:t.surface, borderWidth:1, borderColor:t.border, paddingHorizontal:8}]}><Text style={[S.small,{color: wtIsolationFilter==="worktree"?"white":t.muted}]}>wt</Text></TouchableOpacity>
                    <TouchableOpacity onPress={()=>setWtIsolationFilter(wtIsolationFilter==="local"? null:"local")} style={[S.btn,{backgroundColor: wtIsolationFilter==="local"? t.accent:t.surface, borderWidth:1, borderColor:t.border, paddingHorizontal:8}]}><Text style={[S.small,{color: wtIsolationFilter==="local"?"white":t.muted}]}>local</Text></TouchableOpacity>
                  </View>
                </View>
              )}
            </View>

            {wtTab==="workspaces" && (
              <View style={{marginHorizontal: layout.compact?0:10}}>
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
                        <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center"}}>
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
              <View style={{marginHorizontal: layout.compact?0:10}}>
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
              <View style={{marginHorizontal: layout.compact?0:10}}>
                {worktreeMap.projects.map((p:any,i:number)=>(
                  <View key={p.projectId||i} style={[S.card,{margin:0, marginBottom:8, borderLeftWidth:3, borderLeftColor: p.kind==="git"? t.success:t.muted}]}>
                    <View style={{flexDirection:"row", justifyContent:"space-between"}}>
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
              <View style={{marginHorizontal: layout.compact?0:10}}>
                {worktreeMap.coordinatorRegistry ? Object.entries(worktreeMap.coordinatorRegistry.coordinators as any).map(([cid, c]:any)=>{
                  const cc:any=c;
                  const cwdShort = String(cc.cwd||"").replace("/home/x/.paseo/worktrees/3h9qcdkg/","~/.paseo/").replace("/run/media/x/2BFD-AF42","~/.main");
                  return (
                    <View key={cid} style={[S.card,{margin:0, marginBottom:8, borderLeftWidth:3, borderLeftColor: cc.status==="idle"? t.success:t.warn}]}>
                      <View style={{flexDirection:"row", justifyContent:"space-between"}}>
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
              <View style={{marginHorizontal: layout.compact?0:10}}>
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


        {tab==="logs" && <View style={S.card}>
          <View style={{flexDirection:"row", justifyContent:"space-between", alignItems:"center", backgroundColor:t.bg, padding:10, borderRadius:8, borderWidth:1, borderColor:t.border, marginBottom:8}}>
            <View style={{flexDirection:"row", alignItems:"center", gap:8, flex:1}}>
              <View style={{width:28, height:28, borderRadius:14, backgroundColor:t.accent+"22", justifyContent:"center", alignItems:"center"}}><Icon name="Terminal" size={14} color={t.accent} /></View>
              <View style={{flex:1}}>
                <Text style={{color:t.text, fontWeight:"700", fontSize:13}}>Any Log Viewer</Text>
                <Text style={S.small}>{logs.length} lines • daemon/system/custom • Errors toggle</Text>
              </View>
            </View>

          </View>
          <View style={{flexDirection:"row", marginBottom:8, gap:6}}>
            {(["daemon","system","custom"] as const).map(src=>(
              <TouchableOpacity key={src} onPress={()=>setLogSource(src)} style={[S.btn,{backgroundColor: logSource===src? t.accent:t.surface, borderWidth:1, borderColor: logSource===src? t.accent:t.border, flex:1}]}>
                <Text style={[S.btnT,{color: logSource===src?"white":t.muted}]}>{src}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity onPress={()=>setLogFilter(logFilter?"": "error")} style={[S.btn,{backgroundColor: logFilter? t.warn:t.surface, borderWidth:1, borderColor:t.border}]}>
              <Text style={[S.btnT,{color: logFilter?"white":t.muted}]}>{logFilter?"All":"Errors"}</Text>
            </TouchableOpacity>
          </View>
          <Text style={S.small}>{logs.length} lines</Text>
          {logs.length===0 ? <Text style={[S.small,{marginTop:8}]}>No logs</Text> :
            logs.slice(-30).map((l:any,i:number)=><View key={i} style={{borderLeftWidth:2, borderLeftColor: l.level==="error"?t.error: l.level==="warn"?t.warn:t.border, paddingLeft:6, marginBottom:5, marginTop:4}}><Text style={S.mono} numberOfLines={2}>{l.message.slice(0,200)}</Text><Text style={S.small}>{l.level} • {l.timestamp.slice(11,19)}</Text></View>)}
        </View>}


      </ScrollView>
    </View>
  );
}
export default DashboardSurface;