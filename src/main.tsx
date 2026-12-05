import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { DownloadProvider } from "./Downloads";
import { ToastProvider } from "./Toasts";
import "@fontsource/noto-sans/400.css";
import "@fontsource/noto-sans/500.css";
import "@fontsource/noto-sans/600.css";
import "@fontsource/noto-sans/700.css";
import "./styles.css";
// Release builds show no browser menu (Back / Refresh / Inspect); text fields keep copy and paste.
if (!import.meta.env.DEV)
  document.addEventListener("contextmenu", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target?.closest("input, textarea, [contenteditable=true]"))
      event.preventDefault();
  });
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ToastProvider>
      <DownloadProvider>
        <App />
      </DownloadProvider>
    </ToastProvider>
  </React.StrictMode>,
);
