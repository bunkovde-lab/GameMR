import { useEffect, useRef } from 'react';
import menuRoomUrl from '../../../assets/audio/menu_room.ogg';
import { useMusicState } from './useMusic';

export function MenuAmbience() {
  const audio = useRef<HTMLAudioElement>(null);
  const { settings, waitingForGesture } = useMusicState();
  const { muted, volume } = settings;

  useEffect(() => {
    const player = audio.current;
    return () => { if (player && !player.paused) player.pause(); };
  }, []);

  useEffect(() => {
    const player = audio.current;
    if (!player) return;
    const update = () => {
      player.volume = volume * volume * 0.35;
      if (muted || waitingForGesture || document.hidden || volume === 0) {
        if (!player.paused) player.pause();
        return;
      }
      if (player.paused) void player.play().catch(() => {});
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, [muted, volume, waitingForGesture]);

  return <audio ref={audio} src={menuRoomUrl} loop preload="none" data-testid="menu-ambience" />;
}
