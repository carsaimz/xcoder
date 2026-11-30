/**
 * Silent marketplace plugin auto-update (VS Code extension parity).
 *
 * Boot flow: plugins load first, then this sweep compares every installed
 * plugin against the bundled registry and re-installs outdated ones with
 * no dialogs. installPlugin() hot-reloads the new script, so a fixed
 * plugin (e.g. Inspector 1.3.0 after months stuck on 1.0.x) starts working
 * in the SAME session — the user never has to reinstall plugins by hand
 * again. Disabled plugins get their files refreshed without a reload.
 */

import toast from "components/toast";
import { outdatedPlugins } from "lib/checkPluginsUpdate";
import installPlugin from "lib/installPlugin";
import settings from "lib/settings";

/** One marketplace plugin update, for the result toast/log. */
export default async function autoUpdatePlugins() {
	let outdated;
	try {
		outdated = await outdatedPlugins();
	} catch (error) {
		window.log?.(
			"error",
			`Plugin auto-update sweep failed: ${error?.message || error}`,
		);
		return [];
	}
	if (!outdated.length) return [];

	const disabledMap = settings.value.pluginsDisabled || {};
	const updated = [];

	for (const plugin of outdated) {
		try {
			await installPlugin(plugin.id, plugin.name, undefined, false, {
				silent: true,
				hotReload: disabledMap[plugin.id] !== true,
			});
			updated.push(plugin);
			toast(`${plugin.name} → v${plugin.latest}`, 3000);
		} catch (error) {
			window.log?.(
				"error",
				`Plugin auto-update failed for ${plugin.id}: ${error?.message || error}`,
			);
		}
	}

	return updated;
}
