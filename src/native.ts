import { invoke, isTauri } from "@tauri-apps/api/core";
export const desktop = isTauri();
export async function native<T>(
  action: string,
  input: Record<string, unknown> = {},
): Promise<T> {
  if (!desktop)
    throw new Error("Open the Noir desktop app to use this feature.");
  return invoke<T>("request", { action, input });
}
