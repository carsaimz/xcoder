import { openDownloadsPage } from "pages/downloads";

/**
 * Downloads sidebar app (v1.8.51) — «adicionar algo como página, no app,
 * que exibe tudo o que tem guardado lá». Everything the app saves — plugin
 * zips, APKs, Sketch2Code HTML, Icon Studio SVG, Scraper pages — lands in
 * the app-private DATA_STORAGE/Download folder that the file browser
 * cannot reach. This LAUNCHER app opens the full-screen Downloads viewer
 * where users can browse, open and delete all of it.
 */

export default [
	"cod:folder",
	"downloads",
	strings["downloads folder"] || "Downloads",
	() => {},
	false,
	() => {
		openDownloadsPage().catch((error) => console.error(error));
	},
	{ titleKey: "downloads folder", group: "tools", launcher: true },
];
