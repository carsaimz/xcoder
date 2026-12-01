import { openLanServerPage } from "pages/lanServer";

/**
 * LAN server sidebar app (v1.8.52) — «servidor LAN»: one tap opens the
 * full-screen page that shares the workspace (or the Downloads folder)
 * over HTTP at http://<device-ip>:<port>/ for other devices of the same
 * Wi-Fi/hotspot (laptops, second phones, smart TVs). Launcher only — the
 * server state itself lives in lib/lanServer.
 */

export default [
	"cod:radio-tower",
	"lanServer",
	strings["lan server"] || "LAN server",
	() => {},
	false,
	() => {
		openLanServerPage().catch((error) => console.error(error));
	},
	{ titleKey: "lan server", group: "tools", launcher: true },
];
