/**
 * Marketplace plugin updates — REAL detection.
 *
 * The previous implementation always returned [] ("offline-first"), which
 * silently froze every installed plugin at the version it was downloaded:
 * the Inspector plugin shipped four fixed releases (1.0→1.1→1.2→1.3) while
 * the user's device kept running the very first zip with the dead Elements
 * tab — the plugin "still does not work" despite the fixes (user reports
 * across v1.8.46–v1.8.49).
 *
 * The registry itself IS bundled with the app (`res/plugin-registry.json`,
 * optionally refreshed from the remote registry when online), so comparing
 * the installed plugin.json version against it needs no server. The result
 * feeds both the boot auto-update (lib/pluginUpdates.js) and the "plugin
 * updates" notification.
 */

import fsOperation from "fileSystem";
import pluginRegistry from "lib/pluginRegistry";
import Url from "utils/Url";
import { isVersionGreater } from "utils/version";

/**
 * Lists installed plugins whose marketplace version is newer.
 * @returns {Promise<Array<{id: string, installed: string, latest: string, name: string}>>}
 */
export async function outdatedPlugins() {
	const outdated = [];
	try {
		if (!(await fsOperation(PLUGIN_DIR).exists())) return outdated;
		const installed = await fsOperation(PLUGIN_DIR).lsDir();
		await Promise.all(
			installed.map(async (item) => {
				try {
					const id = Url.basename(item.url);
					const manifest = await fsOperation(
						Url.join(item.url, "plugin.json"),
					).readFile("json");
					const entry = await pluginRegistry.get(id);
					if (
						entry?.version &&
						isVersionGreater(entry.version, manifest.version)
					) {
						outdated.push({
							id,
							installed: String(manifest.version || "0"),
							latest: String(entry.version),
							name: entry.name || manifest.name || id,
						});
					}
				} catch (error) {
					// a broken manifest must never abort the sweep
					window.log?.(
						"warn",
						`Plugin update check skipped ${item.url}: ${error?.message || error}`,
					);
				}
			}),
		);
	} catch (error) {
		window.log?.(
			"error",
			`Plugin update check failed: ${error?.message || error}`,
		);
	}
	return outdated;
}

/**
 * @returns {Promise<string[]>} ids of plugins with a newer marketplace version
 */
export default async function checkPluginsUpdate() {
	const outdated = await outdatedPlugins();
	return outdated.map((plugin) => plugin.id);
}
