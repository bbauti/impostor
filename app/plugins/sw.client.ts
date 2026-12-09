// A new version takes over silently; the page is never reloaded mid-game.
export default defineNuxtPlugin(() => {
  if (!import.meta.dev && "serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {})
  }
})
