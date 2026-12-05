import { createContext } from "react";
export type ContentPreferences = {
  autoplayTrailers: boolean;
  hideMatureWarnings: boolean;
  showNewOptions: boolean;
  rememberFilters: boolean;
  hidePlaytime: boolean;
  hideReady: boolean;
  hideClassicsBadge: boolean;
  hideSteamBadge: boolean;
  hideEpicBadge: boolean;
  animatedArtwork: boolean;
};
export type SystemPreferences = {
  closeToTray: boolean;
  launchAtStartup: boolean;
  startMinimized: boolean;
  reduceMotion: boolean;
  discordPresence: boolean;
};
export const defaultSystem: SystemPreferences = {
  closeToTray: true,
  launchAtStartup: false,
  startMinimized: true,
  reduceMotion: false,
  discordPresence: true,
};
export type NotificationPreferences = {
  downloadComplete: boolean;
  gameReady: boolean;
  newRelease: boolean;
  desktop: boolean;
  position: string;
  volume: number;
};
export type DeviceSettings = {
  content: ContentPreferences;
  notifications: NotificationPreferences;
  system: SystemPreferences;
};
export const defaultContent: ContentPreferences = {
  autoplayTrailers: true,
  hideMatureWarnings: false,
  showNewOptions: true,
  rememberFilters: false,
  hidePlaytime: false,
  hideReady: false,
  hideClassicsBadge: false,
  hideSteamBadge: false,
  hideEpicBadge: false,
  animatedArtwork: false,
};
export const defaultNotifications: NotificationPreferences = {
  downloadComplete: true,
  gameReady: true,
  newRelease: false,
  desktop: true,
  position: "bottom-right",
  volume: 0.15,
};
export const defaultDevice: DeviceSettings = {
  content: defaultContent,
  notifications: defaultNotifications,
  system: defaultSystem,
};
export const ContentContext = createContext(defaultContent);
export async function notificationSound(volume: number) {
  if (volume <= 0) return;
  const context = new AudioContext();
  try {
    await context.resume();
    const tone = context.createOscillator(),
      gain = context.createGain();
    tone.type = "sine";
    tone.frequency.setValueAtTime(660, context.currentTime);
    gain.gain.setValueAtTime(Math.min(1, volume) * 0.12, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.18);
    tone.connect(gain);
    gain.connect(context.destination);
    tone.start();
    tone.stop(context.currentTime + 0.2);
    tone.onended = () => {
      void context.close();
    };
  } catch {
    await context.close();
  }
}
