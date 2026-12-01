import rightDock from "components/rightDock";
import floatingWindow from "components/sidebar/floatingWindow";
import toast from "components/toast";
import tag from "html-tag-js";
import logger from "lib/logger";
import appSettings from "lib/settings";
import SidebarApp from "./sidebarApp";

const SIDEBAR_APPS_LAST_SECTION = "sidebarAppsLastSection";

/**@type {HTMLElement} */
let $apps;
/**@type {HTMLElement} */
let $sidebar;
/**@type {string} */
let currentSection = localStorage.getItem(SIDEBAR_APPS_LAST_SECTION);
/**@type {SidebarApp[]} */
const apps = [];

/**
 * @param {string} icon icon of the app
 * @param {string} id id of the app
 * @param {HTMLElement} el element to show in sidebar
 * @param {string} title title of the app
 * @param {(container:HTMLElement)=>(void|Function)} initFunction
 * @param {boolean} prepend weather to show this app at the top of the sidebar or not
 * @param {(container:HTMLElement)=>void} onSelected
 * @param {{tabbed?: boolean}} [opts] tabbed apps host their UI in an editor tab
 * @returns {void}
 */
function add(
	icon,
	id,
	title,
	initFunction,
	prepend = false,
	onSelected = () => {},
	opts = {},
) {
	currentSection ??= id;

	const app = new SidebarApp(icon, id, title, initFunction, onSelected, opts);
	apps.push(app);
	app.install(prepend);

	// tabbed and launcher apps never own the sidebar panel on restore;
	// docked (native) apps restore their panel even in floating mode —
	// only floating tools boot with no panel (first tap opens it)
	if (
		currentSection === id &&
		!opts.tabbed &&
		!opts.launcher &&
		(!floatingWindow.floatingEnabled() || !opts.floating)
	) {
		setActiveApp(id);
	}
	// floating apps are NEVER auto-activated during boot: the floating
	// window refuses to open while bootHold is set, and an app marked
	// active without a window renders every later fetch into a detached
	// container («retorna 200 mas nada aparece»). First tap opens it.
}

/**
 * Removes a sidebar app with the given ID.
 * @param {string} id - The ID of the sidebar app to remove.
 * @returns {void}
 */
function remove(id) {
	const app = apps.find((app) => app.id === id);
	if (!app) return;
	const wasActive = app.active;
	app.remove();
	apps.splice(apps.indexOf(app), 1);
	if (wasActive && apps.length > 0) {
		const preferredApp = apps.find((app) => app.id === currentSection);
		setActiveApp(preferredApp?.id || apps[0].id);
		return;
	}

	if (!apps.length) {
		currentSection = null;
		localStorage.removeItem(SIDEBAR_APPS_LAST_SECTION);
	}
}

/**
 * Cached promise of the Sidebar module — one dynamic import shared by
 * every call site (panel title, hide-on-toggle, show hooks). Repeated
 * `import()` calls fired from event handlers settle unpredictably late
 * in some environments; awaiting the cached promise is a microtask.
 * @returns {Promise<{default: object}>}
 */
let $sidebarModulePromise = null;
function sidebarModule() {
	$sidebarModulePromise ??= import("components/sidebar");
	return $sidebarModulePromise;
}

/**
 * Initialize sidebar apps
 * @param {HTMLElement} $el
 */
function init($el) {
	$sidebar = $el;
	$apps = $sidebar.get(".app-icons-container");
	$apps.addEventListener("click", onclick);
	SidebarApp.init($el, $apps);
	attachLongPressTooltips($apps);
	// floating window / right dock closed by their header buttons
	document.addEventListener("sidebar-float-closed", (e) => {
		if (currentSection === e.detail?.id) {
			currentSection = null;
			localStorage.removeItem(SIDEBAR_APPS_LAST_SECTION);
		}
		// closing the window frees the title bar again
		sidebarModule()
			.then(({ default: SidebarModule }) =>
				SidebarModule.setPanelTitle?.("", []),
			)
			.catch(() => {});
	});
	// the dock's "open as window" button hands the app back to a
	// floating window (sidebarApp owns the show logic)
	document.addEventListener("sidebar-app-undock", (e) => {
		const app = apps.find((candidate) => candidate.id === e.detail?.id);
		if (!app || !app.floating) return;
		rightDock.setPref?.(app.id, false);
		setActiveApp(app.id);
		hideSidebar();
	});
	// keep the panel title bar in sync with retranslated titles: the
	// per-app langchange listeners run first, so re-push on a following
	// task ("rebuild after the per-app langchange listeners refreshed")
	document.addEventListener("langchange", () => {
		setTimeout(() => {
			const app = apps.find((candidate) => candidate.id === currentSection);
			if (!app) return;
			sidebarModule()
				.then(({ default: SidebarModule }) =>
					SidebarModule.setPanelTitle?.(
						usesFloat(app) ? "" : app.title,
						usesFloat(app) ? [] : app.titleActions,
					),
				)
				.catch(() => {});
		}, 0);
	});
	// when the sidebar opens while a tool window is visible, slide the
	// window out of the sidebar's area — options must never sit behind it
	sidebarModule()
		.then(({ default: SidebarModule }) =>
			SidebarModule.on?.("show", floatingWindow.avoidSidebar),
		)
		.catch(() => {});
}

/**
 * Loads all sidebar apps.
 *
 * Each registration is isolated: a throw inside one app's module evaluation
 * or init function used to reject the whole loadApps() promise, which — via
 * the unguarded `await sidebarApps.loadApps()` in main.js — aborted the rest
 * of the boot chain (editorManager.onupdate, quicktools visibility, folder/
 * file restore, welcome tab, terminal...). That is how a single missing
 * `import Sidebar` in the AI app froze the entire editor at startup
 * ("Sidebar is not defined", v1.4.19 → v1.5.0). Now a failing app is logged
 * and skipped; the remaining apps still register.
 */
async function loadApps() {
	const loaders = [
		// VS Code activity bar order: explorer, search, source
		// control, AI, extensions — then the tool group
		["files", () => import("./files")],
		["searchInFiles", () => import("./searchInFiles")],
		["git", () => import("./git")],
		// task runner: npm scripts of the open project (v1.8.47)
		["tasks", () => import("./tasks")],
		["ai", () => import("./ai")],
		["extensions", () => import("./extensions")],
		// webdev utilities (shadow/gradient/card/placeholder generators)
		// — moved INSIDE the «Ferramentas» hub (v1.8.45, user request);
		// the hub itself gains its own sidebar launcher below, so every
		// tool (Inspector, Scraper, Analyzer, Learn, Libs, console,
		// Website, generators) is one tap away from the activity bar
		["tools", () => import("./tools")],
		// study catalog back as its own icon (v1.8.43) — a launcher
		// that opens the full-screen Learn page on tap
		["learn", () => import("./learn")],
		// Downloads viewer (v1.8.51): everything the app saves (plugin
		// zips, APKs, Sketch2Code/Icon Studio/Scraper output) lives in the
		// app-private DATA_STORAGE/Download folder — one tap to see it
		["downloads", () => import("./downloads")],
		// LAN server (v1.8.52): share the workspace/Downloads over HTTP
		// at http://<device-ip>:<port>/ for other devices of the network
		["lanServer", () => import("./lanServer")],
		["notification", () => import("./notification")],
		["profileApp", () => import("./profile")],
		["settingsApp", () => import("./settings")],
		["aboutApp", () => import("./about")],
	];
	// NOTE: the "updates" launcher app was removed on purpose — the
	// changelog stays reachable from About ("Actualizações").

	for (const [id, loader] of loaders) {
		try {
			add(...(await loader()).default);
		} catch (error) {
			logger.log(
				"error",
				`Failed to register sidebar app "${id}": ${error?.message || error}\n${error?.stack || ""}`,
			);
			toast(
				`${strings["sidebar app error"] || "App indisponível"}: ${id}`,
				3500,
			);
		}
	}
}

/**
 * Ensures that at least one app is active.
 * Call this AFTER all plugins have been loaded to handle cases where
 * the stored section was from an uninstalled plugin.
 * @returns {void}
 */
function ensureActiveApp() {
	const activeApps = apps.filter((app) => app.active);
	if (activeApps.length === 1) return;

	// only DOCKED apps may own the boot activation: floating tools would
	// be marked active while their window cannot open yet (bootHold),
	// leaving a highlighted icon that renders nothing
	const docked = (app) => !app.tabbed && !usesFloat(app);

	if (activeApps.length > 1) {
		const preferredActiveApp = activeApps.find(
			(app) => app.id === currentSection && docked(app),
		);
		setActiveApp(preferredActiveApp?.id || activeApps.find(docked)?.id);
		return;
	}

	if (apps.length > 0) {
		const preferredApp =
			apps.find((app) => app.id === currentSection && docked(app)) ||
			apps.find(docked) ||
			apps.find((app) => !app.tabbed);
		setActiveApp(preferredApp?.id || apps[0].id);
	}
}

/**
 * Gets the container of the app with the given ID.
 * @param {string} id
 * @returns
 */
function get(id) {
	const app = apps.find((app) => app.id === id);
	return app.container;
}

/**
 * VS Code-style badge on an activity bar icon.
 * @param {string} id app id
 * @param {number|boolean|null} value number -> count pill, true -> dot, falsy -> clear
 * @returns {boolean} false when no app with that id exists
 */
function setBadge(id, value) {
	const app = apps.find((candidate) => candidate.id === id);
	if (!app) return false;
	app.setBadge(value);
	return true;
}

/**
 * Handles click on sidebar apps
 * @param {MouseEvent} e
 */
function onclick(e) {
	// Use closest() so taps on the inner SVG glyph (path/svg) still resolve
	// to the app icon — fixes the "need multiple taps" bug where the event
	// target was a child of the icon without the data-action attribute.
	const $target = e.target.closest?.('[data-action="sidebar-app"]');
	if (!$target) return;
	const { id } = $target.dataset;

	pulseApp(id);
}

/**
 * Activates the given sidebar app and deactivates all others.
 * @param {string} id
 * @returns {void}
 */
function setActiveApp(id) {
	const app = apps.find((app) => app.id === id);
	if (!app) return;
	const floatMode = usesFloat(app);
	// switching from an open tool window to a docked app drops the window
	if (!floatMode) {
		const windowId = floatingWindow.activeWindowId();
		if (windowId && windowId !== id) floatingWindow.reset();
	}
	// the right dock hosts one app at a time too
	const dockId = rightDock.activeWindowId?.();
	if (dockId && dockId !== id) rightDock.reset();

	currentSection = id;
	localStorage.setItem(SIDEBAR_APPS_LAST_SECTION, id);

	for (const currentApp of apps) {
		currentApp.active = currentApp.id === id;
	}
	// the option name only appears once it is pressed: docked panels show
	// it in the sidebar title bar (VS Code view title); windowed tools
	// title their own window instead
	sidebarModule()
		.then(({ default: SidebarModule }) =>
			SidebarModule.setPanelTitle?.(
				floatMode ? "" : app.title,
				floatMode ? [] : app.titleActions,
			),
		)
		.catch(() => {});
}

/**
 * Activates an app; tabbed apps open/focus their editor tab instead of
 * taking over the sidebar panel.
 * @param {string} id
 * @returns {void}
 */
function pulseApp(id) {
	const app = apps.find((app) => app.id === id);
	if (!app) return;

	// Guard: any synchronous throw inside launch()/pulse()/activate()
	// used to bubble to the click handler and kill the icon silently
	// ("Ícone de conta não funciona"). Now it becomes a visible toast.
	try {
		if (app.launcher) {
			app.launch();
			return;
		}
		if (app.tabbed) {
			app.pulse();
			return;
		}
		// tap again on the open window = close it (VS Code toggle);
		// minimized windows restore instead of closing
		if (app.active && usesFloat(app) && floatingWindow.isOpenFor(id)) {
			if (floatingWindow.isMinimized()) {
				floatingWindow.toggleMinimize();
				return;
			}
			floatingWindow.close();
			return;
		}
		// tap again on the anchored right panel = hide it
		if (app.active && rightDock.isOpenFor(id)) {
			rightDock.close();
			return;
		}
		// opening a floating tool hands the screen to its window: the
		// sidebar (rail + panel space) only stays up for docked apps
		const activatesFloat = usesFloat(app) && !app.active;
		// tap again on a docked panel = classic toggle: hide the
		// sidebar, keep the panel docked for when it reopens
		if (app.active && !usesFloat(app)) {
			hideSidebar();
			return;
		}
		setActiveApp(id);
		// an app can sit "active" without a visible host (boot restore
		// marked it while bootHold blocked the window, and the active-
		// setter early-returned above) — the tap MUST still surface it,
		// otherwise the option is highlighted yet dead
		app.ensureWindowVisible?.();
		if (activatesFloat) hideSidebar();
	} catch (error) {
		logger.log(
			"error",
			`Sidebar app "${id}" failed: ${error?.message || error}`,
		);
		toast(
			`${strings["sidebar app error"] || "Não foi possível abrir"}: ${app.title || id}`,
			3500,
		);
	}
}

/** Whether the app opens as a floating window in the current mode. */
function usesFloat(app) {
	return Boolean(app?.floating && floatingWindow.floatingEnabled());
}

/**
 * Switches a dock-capable app between the anchored right panel and the
 * floating window (AI chat pin button).
 * @param {string} id app id
 * @param {boolean} anchored true = anchor to the right edge
 * @returns {boolean} false when no app with that id exists
 */
function setAppAnchored(id, anchored) {
	const app = apps.find((candidate) => candidate.id === id);
	if (!app) return false;
	app.setAnchored?.(anchored);
	return true;
}

/** Whether the app is currently configured to open anchored. */
function isAppAnchored(id) {
	const app = apps.find((candidate) => candidate.id === id);
	return Boolean(app?.dockable && rightDock.prefEnabled?.(id));
}

/** Hides the sidebar overlay (dynamic import keeps boot order safe). */
function hideSidebar() {
	sidebarModule()
		.then(({ default: SidebarModule }) => SidebarModule.hide?.())
		.catch(() => {});
}

export default {
	init,
	add,
	get,
	remove,
	setBadge,
	loadApps,
	ensureActiveApp,
	setActiveApp,
	pulseApp,
	setAppAnchored,
	isAppAnchored,
};

// --- long-press tooltip (VS Code shows view labels on hover; on touch we
// show them on hold, since the native title attribute never appears) ------
const TOOLTIP_HOLD_MS = 500;
/**@type {ReturnType<typeof setTimeout>|null} */
let tooltipTimer = null;
/**@type {HTMLElement|null} */
let $tooltip = null;

/**
 * Shows the app title when an activity bar icon is pressed and held.
 * @param {HTMLElement} $container the .app-icons-container element
 * @returns {void}
 */
function attachLongPressTooltips($container) {
	$container.addEventListener("touchstart", onTooltipTouchStart, {
		passive: true,
	});
	$container.addEventListener("touchmove", dismissTooltip, { passive: true });
	$container.addEventListener("touchend", dismissTooltip, { passive: true });
	$container.addEventListener("touchcancel", dismissTooltip, {
		passive: true,
	});
}

/**
 * @param {TouchEvent} e
 * @returns {void}
 */
function onTooltipTouchStart(e) {
	const $icon = e.target?.closest?.('[data-action="sidebar-app"]');
	if (!$icon) return;
	clearTimeout(tooltipTimer);
	tooltipTimer = setTimeout(() => showTooltip($icon), TOOLTIP_HOLD_MS);
}

/**
 * @param {HTMLElement} $icon
 * @returns {void}
 */
function showTooltip($icon) {
	dismissTooltip();
	const app = apps.find((candidate) => candidate.id === $icon.dataset.id);
	const title = app?.title || $icon.title || "";
	if (!title) return;

	$tooltip = tag("div", { className: "apps-tooltip", textContent: title });
	document.body.append($tooltip);

	const rect = $icon.getBoundingClientRect();
	const tip = $tooltip.getBoundingClientRect();
	const top = Math.min(
		Math.max(rect.top + rect.height / 2 - tip.height / 2, 8),
		window.innerHeight - tip.height - 8,
	);
	const left = Math.min(rect.right + 10, window.innerWidth - tip.width - 8);
	$tooltip.style.top = `${Math.max(top, 8)}px`;
	$tooltip.style.left = `${Math.max(left, 8)}px`;
	$tooltip.classList.add("show");
}

/**
 * @returns {void}
 */
function dismissTooltip() {
	clearTimeout(tooltipTimer);
	tooltipTimer = null;
	if ($tooltip) {
		$tooltip.remove();
		$tooltip = null;
	}
}
