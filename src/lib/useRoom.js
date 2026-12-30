import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { rpc, AppError } from './api';

/**
 * 방 상태 구독
 * - rooms.version 이 바뀌면(Realtime) 전체 상태를 다시 가져옴
 * - 웹소켓이 끊겨도 동작하도록 주기적 폴링 + 화면 복귀 시 즉시 갱신
 * - presenceKey 가 있으면 접속 상태(온라인)를 알림, 사회자는 online 목록을 받음
 */
export function useRoom(roomId, token, { pollMs = 8000, presenceKey = null, jitter = true, versionPollMs = 0 } = {}) {
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);
  const [online, setOnline] = useState(() => new Set());
  const [connected, setConnected] = useState(false);
  const reqSeq = useRef(0);
  const timer = useRef(null);

  const refresh = useCallback(async () => {
    if (!roomId) return;
    const my = ++reqSeq.current;
    try {
      const data = await rpc('get_state', { p_room: roomId, p_token: token || null });
      if (my !== reqSeq.current) return; // 더 최신 요청이 있음
      setState({ ...data, _token: token || null });
      setError(null);
    } catch (e) {
      if (my !== reqSeq.current) return;
      setError(e);
    }
  }, [roomId, token]);

  // 여러 명이 동시에 요청하지 않도록 약간의 지연을 두고 갱신 (큰 화면은 한 대라 지연 없이: jitter=false)
  const scheduleRefresh = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(refresh, jitter ? 50 + Math.random() * 350 : 0);
  }, [refresh, jitter]);

  // 가벼운 변경 감지: rooms.version 만 자주 읽고, 바뀌면 바로 전체 재조회 (Realtime 이 늦거나 끊겨도 빠르게)
  // 큰 화면처럼 한두 대만 쓰는 화면에서만 켜요 (versionPollMs > 0)
  useEffect(() => {
    if (!roomId || !versionPollMs) return undefined;
    let last = null;
    let busy = false;
    const id = setInterval(async () => {
      if (busy || document.visibilityState !== 'visible') return;
      busy = true;
      try {
        const { data } = await supabase.from('rooms').select('version').eq('id', roomId).maybeSingle();
        if (data) {
          if (last !== null && data.version !== last) refresh();
          last = data.version;
        }
      } catch { /* 다음 차례에 다시 */ } finally {
        busy = false;
      }
    }, versionPollMs);
    return () => clearInterval(id);
  }, [roomId, versionPollMs, refresh]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!roomId) return undefined;
    const channel = supabase.channel(`room:${roomId}`, {
      config: { presence: { key: presenceKey || `viewer-${Math.random().toString(36).slice(2)}` } },
    });
    channel
      .on('postgres_changes', { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
        () => scheduleRefresh())
      .on('presence', { event: 'sync' }, () => {
        const keys = Object.keys(channel.presenceState()).filter((k) => /^\d+$/.test(k)).map(Number);
        setOnline(new Set(keys));
      })
      .subscribe(async (status) => {
        setConnected(status === 'SUBSCRIBED');
        if (status === 'SUBSCRIBED') {
          scheduleRefresh();
          if (presenceKey) await channel.track({ at: Date.now() });
        }
      });
    return () => {
      supabase.removeChannel(channel);
    };
  }, [roomId, presenceKey, scheduleRefresh]);

  useEffect(() => {
    const id = setInterval(refresh, pollMs);
    const onVis = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', refresh);
    };
  }, [refresh, pollMs]);

  const roomGone = error instanceof AppError && error.code === 'ROOM_NOT_FOUND';
  return { state, error, roomGone, refresh, online, connected };
}
