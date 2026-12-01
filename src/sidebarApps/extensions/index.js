import "./style.scss";
import fsOperation from "fileSystem";
import collapsableList from "components/collapsableList";
import Sidebar from "components/sidebar";
import alert from "dialogs/alert";
import prompt from "dialogs/prompt";
import select from "dialogs/select";
import Ref from "html-tag-js/ref";
import config from "lib/config";
import InstallState from "lib/installState";
import loadPlugin from "lib/loadPlugin";
import pluginRegistry from "lib/pluginRegistry";
import settings from "lib/settings";
import FileBrowser from "pages/fileBrowser";
import plugin from "pages/plugin";
import helpers from "utils/helpers";
import Url from "utils/Url";

/** @type {HTMLElement} */
let $installed = null;
/** @type {HTMLElement} */
let $explore = null;
/** @type {HTMLElement} */
let container = null;
/** @type {HTMLElement} */
let $searchResult = null;

const LIMIT = 50;
const SEARCH_INPUT_WAIT_TIMEOUT = 1000;
let currentPage = 1;
let hasMore = true;
let isLoading = false;
let currentFilter = null;
let filterHasMore = true;
let isFilterLoading = false;

function withSupportedEditor(url) {
	const separator = url.includes("?") ? "&" : "?";
	return `${url}${separator}supported_editor=${config.SUPPORTED_EDITOR}`;
}

const $titleText = Ref();
const $searchInput = Ref();

const $header = (
	<div className="header">
		<div className="title">
			<span ref={$titleText}>{strings.plugins}</span>
			<div className="actions">
				<button type="button" className="icon-button" onclick={filterPlugins}>
					<span className="icon tune" />
				</button>
				<button
					type="button"
					className="icon-button"
					onclick={() => addSource()}
				>
					<span className="icon add" />
				</button>
			</div>
		</div>
		<input
			ref={$searchInput}
			oninput={searchPlugin}
			type="search"
			name="search-ext"
			placeholder={strings.search || "Search"}
		/>
	</div>
);

// Retranslate the plugins panel header the moment the language changes.
document.addEventListener("langchange", () => {
	if ($titleText.el?.isConnected) {
		$titleText.el.textContent = strings.plugins;
	}
	if ($searchInput.el?.isConnected) {
		$searchInput.el.placeholder = strings.search || "Search";
	}
});

// Reload the explore list whenever the marketplace registry refreshes in
// the background (remote/custom fetch completed).
document.addEventListener("pluginregistryupdate", () => {
	if ($explore && !$explore.collapsed) {
		loadExplore.call($explore);
	}
});

let searchTimeout = null;
let installedPlugins = [];

export default [
	"cod:extensions", // icon
	"extensions", // id
	strings.plugins, // title
	initApp, // init function
	false, // prepend
	onSelected, // onSelected function
	{ titleKey: "plugins", group: "primary" },
];

/**
 * On selected handler for files app
 * @param {HTMLElement} el
 */
function onSelected(el) {
	const $scrollableLists = container.getAll(":scope .scroll[data-scroll-top]");
	for (const $el of $scrollableLists) {
		$el.scrollTop = $el.dataset.scrollTop;
	}
}

/**
 * Initialize extension app
 * @param {HTMLElement} el
 */
function initApp(el) {
	container = el;
	container.classList.add("extensions");
	container.content = $header;

	if (!$searchResult) {
		$searchResult = <ul className="list search-result scroll" />;
		container.append($searchResult);
	}

	if (!$explore) {
		$explore = collapsableList(strings.explore);
		$explore.ontoggle = loadExplore;
		$explore.$ul.onscroll = handleScroll;
		container.append($explore);
	}

	if (!$installed) {
		$installed = collapsableList(strings.installed);
		$installed.ontoggle = loadInstalled;
		container.append($installed);
	}

	Sidebar.on("show", onSelected);
}

async function handleScroll(e) {
	if (isLoading || !hasMore) return;

	// collapsableList invokes onscroll with `this` = <ul> and NO event
	// (e is undefined) — the old `e.target` threw on every scroll and
	// silently killed the infinite loading of the plugins list.
	const $list = e?.target || this;
	if (!$list) return;
	const { scrollTop, scrollHeight, clientHeight } = $list;

	if (scrollTop + clientHeight >= scrollHeight - 50) {
		await loadMorePlugins();
	}
}

async function handleFilterScroll(e) {
	if (isFilterLoading || !filterHasMore || !currentFilter) return;

	const $list = e?.target || this;
	if (!$list) return;
	const { scrollTop, scrollHeight, clientHeight } = $list;

	if (scrollTop + clientHeight >= scrollHeight - 50) {
		await loadFilteredPlugins(currentFilter, false);
	}
}

async function loadMorePlugins() {
	try {
		isLoading = true;
		startLoading($explore);

		const all = await pluginRegistry.list();
		const start = (currentPage - 1) * LIMIT;
		const newPlugins = all.slice(start, start + LIMIT);

		if (start + LIMIT >= all.length) {
			hasMore = false;
		}

		installedPlugins = await listInstalledPlugins();
		const pluginElements = newPlugins.map(ListItem);
		$explore.$ul.append(...pluginElements);

		currentPage++;
		updateHeight($explore);
	} catch (error) {
		window.log("error", error);
	} finally {
		isLoading = false;
		stopLoading($explore);
	}
}

async function loadFilteredPlugins(filterState, isInitial = false) {
	if (isFilterLoading || !filterHasMore || !filterState) return;

	try {
		isFilterLoading = true;

		const { items, hasMore } = await getFilteredPlugins(filterState);

		if (currentFilter !== filterState) {
			return;
		}

		installedPlugins = await listInstalledPlugins();
		const pluginElements = items.map(ListItem);
		if (pluginElements.length) {
			$searchResult.append(...pluginElements);
		} else if (isInitial) {
			$searchResult.append(
				<span className="error empty">
					{strings["no plugins found"] || strings.empty || "No plugins found"}
				</span>,
			);
		}

		filterHasMore = hasMore;
		if (!filterHasMore) {
			$searchResult.onscroll = null;
		}

		updateHeight($searchResult);
	} catch (error) {
		window.log("error", "Error loading filtered plugins:");
		window.log("error", error);
	} finally {
		isFilterLoading = false;
	}
}

async function searchPlugin() {
	clearTimeout(searchTimeout);
	searchTimeout = setTimeout(async () => {
		await runSearch(this.value);
	}, 500);
}

async function runSearch(query) {
	// Clear filter when searching
	currentFilter = null;
	filterHasMore = true;
	isFilterLoading = false;
	$searchResult.onscroll = null;

	$searchResult.content = "";

	query = String(query || "").trim();
	if (!query) return;

	try {
		$searchResult.classList.add("loading");
		const plugins = await pluginRegistry.search(query);

		installedPlugins = await listInstalledPlugins();
		$searchResult.content = plugins.length ? (
			plugins.map(ListItem)
		) : (
			<span className="error empty">
				{strings["no plugins found"] || strings.empty || "No plugins found"}
			</span>
		);
		updateHeight($searchResult);
	} catch (error) {
		window.log("error", error);
		$searchResult.content = <span className="error">{strings.error}</span>;
	} finally {
		$searchResult.classList.remove("loading");
	}
}

function getSearchInput() {
	return container?.querySelector('input[name="search-ext"]');
}

function waitForSearchInput() {
	const startTime = Date.now();

	return new Promise((resolve) => {
		const check = () => {
			const searchInput = getSearchInput();
			if (searchInput || Date.now() - startTime >= SEARCH_INPUT_WAIT_TIMEOUT) {
				resolve(searchInput);
				return;
			}

			requestAnimationFrame(check);
		};

		check();
	});
}

export async function openWithSearch(query) {
	Sidebar.show();
	document
		.querySelector('[data-action="sidebar-app"][data-id="extensions"]')
		?.click();

	const searchInput = await waitForSearchInput();
	if (!searchInput) return;

	searchInput.value = query;
	clearTimeout(searchTimeout);
	void runSearch(query);
}

async function filterPlugins() {
	const verifiedLabel = strings["verified publisher"];
	const authorLabel = strings.author || strings.name;
	const keywordsLabel = strings.keywords;

	const filterItems = [
		{ value: "orderBy:top_rated", text: strings.top_rated },
		{ value: "orderBy:newest", text: strings.newly_added },
		{ value: "orderBy:downloads", text: strings.most_downloaded },
		{ value: "attribute:verified", text: verifiedLabel },
		{ value: "attribute:author", text: authorLabel },
		{ value: "attribute:keywords", text: keywordsLabel },
	];

	const filterConfig = {
		"orderBy:top_rated": {
			type: "orderBy",
			value: "top_rated",
			baseLabel: strings.top_rated,
		},
		"orderBy:newest": {
			type: "orderBy",
			value: "newest",
			baseLabel: strings.newly_added,
		},
		"orderBy:downloads": {
			type: "orderBy",
			value: "downloads",
			baseLabel: strings.most_downloaded,
		},
		"attribute:verified": {
			type: "verified",
			baseLabel: verifiedLabel,
			value: true,
		},
		"attribute:author": { type: "author", baseLabel: authorLabel },
		"attribute:keywords": { type: "keywords", baseLabel: keywordsLabel },
	};

	const selection = await select(strings.filter || "Filter", filterItems);
	if (!selection) return;

	const option = filterConfig[selection];
	if (!option) return;

	const filterState = {
		...option,
		nextPage: 1,
		buffer: [],
		hasMoreSource: true,
		displayLabel: option.baseLabel,
	};

	if (option.type === "author") {
		const authorName = (
			await prompt(strings["enter author name"], "", "text")
		)?.trim();
		if (!authorName) return;
		filterState.value = authorName.toLowerCase();
		filterState.originalValue = authorName;
		filterState.displayLabel = `${option.baseLabel}: ${authorName}`;
	} else if (option.type === "keywords") {
		const rawKeywords = (
			await prompt(strings["enter keywords"], "", "text")
		)?.trim();
		if (!rawKeywords) return;
		const keywordList = rawKeywords
			.split(",")
			.map((item) => item.trim())
			.filter(Boolean);
		if (!keywordList.length) return;
		filterState.value = keywordList.map((item) => item.toLowerCase());
		filterState.originalValue = keywordList.join(", ");
		filterState.displayLabel = `${option.baseLabel}: ${filterState.originalValue}`;
	}

	currentFilter = filterState;
	filterHasMore = true;
	isFilterLoading = false;
	$searchResult.content = "";

	try {
		$searchResult.classList.add("loading");
		const filterMessage = (
			<div className="filter-message">
				<span>
					{strings["filtered by"]} <strong>{filterState.displayLabel}</strong>
				</span>
				<span
					className="icon clearclose close-button"
					data-action="clear-filter"
					onclick={() => clearFilter()}
				/>
			</div>
		);
		$searchResult.content = [filterMessage];
		$searchResult.onscroll = handleFilterScroll;
		await loadFilteredPlugins(currentFilter, true);
		updateHeight($searchResult);

		function clearFilter() {
			currentFilter = null;
			filterHasMore = true;
			isFilterLoading = false;
			$searchResult.content = "";
			$searchResult.onscroll = null;
			updateHeight($searchResult);
		}
	} catch (error) {
		window.log("error", "Error filtering plugins:");
		window.log("error", error);
		$searchResult.content = <span className="error">{strings.error}</span>;
	} finally {
		$searchResult.classList.remove("loading");
	}
}

async function addSource(sourceType, value = "https://") {
	if (!sourceType) {
		const sourceOption = [
			["remote", strings.remote],
			["local", strings.local],
		];
		sourceType = await select(
			strings["select source"] || "Select Source",
			sourceOption,
		);
	}

	if (!sourceType) return;
	let source;
	if (sourceType === "remote") {
		source = await prompt(strings["enter plugin source"], value, "url");
	} else {
		source = (
			await FileBrowser(
				"file",
				strings["select plugin source"] || "Select plugin source",
			)
		).url;
	}

	if (!source) return;

	try {
		const { default: installPlugin } = await import("lib/installPlugin");
		await installPlugin(source);
		if (!$explore.collapsed) {
			$explore.ontoggle();
		}
		if (!$installed.collapsed) {
			$installed.ontoggle();
		}
	} catch (error) {
		console.error(error);
		window.toast(helpers.errorMessage(error));
		addSource(sourceType, source);
	}
}

async function loadInstalled() {
	if (this.collapsed) return;

	const plugins = await listInstalledPlugins();
	if (!plugins.length) {
		$installed.collapse();
	}
	$installed.$ul.content = plugins.map(ListItem);
	updateHeight($installed);
}

async function loadExplore() {
	if (this.collapsed) return;

	try {
		startLoading($explore);
		currentPage = 1;
		hasMore = true;

		const all = await pluginRegistry.list();
		const plugins = all.slice(0, LIMIT);

		if (plugins.length < LIMIT) {
			hasMore = false;
		}

		installedPlugins = await listInstalledPlugins();
		$explore.$ul.content = plugins.length ? (
			plugins.map(ListItem)
		) : (
			<span className="error empty">
				{strings["no plugins found"] || strings.empty || "No plugins found"}
			</span>
		);
		currentPage++;
		updateHeight($explore);
	} catch (error) {
		console.error("Failed to load plugins in sidebar explore:", error);
		$explore.$ul.content = <span className="error">{strings.error}</span>;
	} finally {
		stopLoading($explore);
	}
}

async function listInstalledPlugins() {
	const plugins = await Promise.all(
		(await fsOperation(PLUGIN_DIR).lsDir()).map(async (item) => {
			const id = Url.basename(item.url);

			try {
				const url = Url.join(item.url, "plugin.json");
				const plugin = await fsOperation(url).readFile("json");

				if (plugin.icon) {
					const iconUrl = getLocalRes(id, plugin.icon);
					try {
						plugin.icon = await helpers.toInternalUri(iconUrl);
					} catch (error) {
						console.warn(
							`Failed to resolve plugin icon for "${id}" in sidebar.`,
							error,
						);
					}
				}

				plugin.installed = true;
				return plugin;
			} catch (error) {
				console.warn(
					`Skipping unreadable installed plugin "${id}" in sidebar.`,
					error,
				);
				return null;
			}
		}),
	);

	return plugins.filter(Boolean);
}

async function getFilteredPlugins(filterState) {
	if (!filterState) return { items: [], hasMore: false };

	// XCoder: registry is local — filter the full local list at once.
	const registry = await pluginRegistry.list();
	const installed = await listInstalledPlugins();
	const seen = new Set();
	const all = [];
	for (const plugin of [...registry, ...installed]) {
		if (seen.has(plugin.id)) continue;
		seen.add(plugin.id);
		all.push(plugin);
	}

	const items = all.filter((plugin) =>
		doesPluginMatchFilter(plugin, filterState),
	);
	return { items, hasMore: false };
}

function doesPluginMatchFilter(plugin, filterState) {
	if (!plugin) return false;

	switch (filterState.type) {
		case "verified":
			return Boolean(plugin.author_verified);
		case "author": {
			const authorName = getPluginAuthorName(plugin);
			if (!authorName) return false;
			return authorName.toLowerCase().includes(filterState.value);
		}
		case "keywords": {
			const pluginKeywords = getPluginKeywords(plugin)
				.map((keyword) => keyword.toLowerCase())
				.filter(Boolean);
			if (!pluginKeywords.length) return false;
			return filterState.value.some((keyword) =>
				pluginKeywords.some((pluginKeyword) => pluginKeyword.includes(keyword)),
			);
		}
		default:
			return true;
	}
}

function getPluginAuthorName(plugin) {
	const { author } = plugin || {};
	if (!author) return "";
	if (typeof author === "string") return author;
	if (typeof author === "object") {
		return author.name || author.username || author.github || "";
	}
	return "";
}

function getPluginKeywords(plugin) {
	const { keywords } = plugin || {};
	if (!keywords) return [];
	if (Array.isArray(keywords)) return keywords;
	if (typeof keywords === "string") {
		try {
			const parsed = JSON.parse(keywords);
			if (Array.isArray(parsed)) return parsed;
		} catch (error) {
			return keywords
				.split(",")
				.map((item) => item.trim())
				.filter(Boolean);
		}
	}
	return [];
}

function startLoading($list) {
	$list.$title.classList.add("loading");
}

function stopLoading($list) {
	$list.$title.classList.remove("loading");
}

/**
 * Marks the given list as "the one taking the panel space" — every other
 * collapsible list collapses (the panel holds at most one open list).
 *
 * Layout itself is pure flexbox (style.scss): the expanded list gets
 * `flex: 1; min-height: 0` and its <ul> has `flex: 1; min-height: 0;
 * overflow-y: auto`, so the list ALWAYS fits the visible panel and its
 * content scrolls. The old JS-injected `max-height: calc(100% - Xpx)`
 * fought those flex rules and could size the list taller than the panel —
 * the container has overflow: hidden, so the bottom of the list became
 * unreachable and scrolling appeared broken ("não dá scroll nos plugins").
 * @param {HTMLElement} $el
 */
function updateHeight($el) {
	removeHeight($installed, $el !== $installed);
	removeHeight($explore, $el !== $explore);
}

/**
 * Collapse helper kept for readability.
 * @param {HTMLElement} $el
 * @param {Boolean} collapse
 */
function removeHeight($el, collapse = false) {
	if (collapse) $el.collapse?.();
}

function getLocalRes(id, name) {
	return Url.join(PLUGIN_DIR, id, name);
}

function ListItem({
	icon,
	name,
	id,
	version,
	downloads,
	installed,
	source,
	price,
	author,
	author_verified,
}) {
	if (installed === undefined) {
		installed = !!installedPlugins.find(({ id: _id }) => _id === id);
	}
	const disabledMap = settings.value.pluginsDisabled || {};
	const enabled = disabledMap[id] !== true;
	// official author always visible on the row (user request: plugins
	// must show «Carsai Mozambique» / XCoder as the author)
	const authorName = getPluginAuthorName({ author });
	const authorPart = authorName
		? `${authorName}${author_verified ? " ✓" : ""}`
		: "";
	const statsPart = installed
		? strings.installed
		: helpers.formatDownloadCount(downloads);
	const subtext = [`v${version}`, authorPart, statsPart]
		.filter(Boolean)
		.join(" • ");
	const $el = (
		<div
			data-plugin-id={id}
			data-plugin-enabled={enabled !== false}
			className="tile"
			style={enabled === false ? { opacity: 0.6 } : {}}
		>
			<span className="icon" style={{ backgroundImage: `url(${icon})` }} />
			<span className="text sub-text" data-subtext={subtext}>
				{name}
			</span>
			{installed ? (
				<>
					{source && (
						<span className="icon replay" data-action="rebuild-plugin" />
					)}
					<span className="icon more_vert" data-action="more-plugin-action" />
				</>
			) : (
				!price && (
					<button
						type="button"
						className="install-btn"
						data-action="install-plugin"
					>
						<span className="icon file_downloadget_app" />
					</button>
				)
			)}
		</div>
	);

	$el.onclick = async (event) => {
		const morePluginActionButton = event.target.closest(
			'[data-action="more-plugin-action"]',
		);
		const installPluginBtn = event.target.closest(
			'[data-action="install-plugin"]',
		);
		const rebuildPluginBtn = event.target.closest(
			'[data-action="rebuild-plugin"]',
		);
		if (morePluginActionButton) {
			more_plugin_action(id, name);
			return;
		}
		if (installPluginBtn) {
			try {
				const regPlugin = await pluginRegistry.get(id);
				const { default: installPlugin } = await import("lib/installPlugin");
				await installPlugin(
					regPlugin?.url || regPlugin?.source || id,
					regPlugin?.name,
				);

				const searchInput = container.querySelector('input[name="search-ext"]');
				if (searchInput) {
					searchInput.value = "";
					$searchResult.content = "";
					// Reset filter state when clearing search results
					currentFilter = null;
					filterHasMore = true;
					isFilterLoading = false;
					$searchResult.onscroll = null;
					updateHeight($searchResult);
					$installed.expand();
				}

				window.toast(strings.success, 3000);
				if (!$explore.collapsed) {
					$explore.ontoggle();
				}
				if (!$installed.collapsed) {
					$installed.ontoggle();
				}
			} catch (err) {
				console.error(err);
				window.toast(helpers.errorMessage(err), 3000);
			}
			return;
		}
		if (rebuildPluginBtn) {
			try {
				const { default: installPlugin } = await import("lib/installPlugin");
				await installPlugin(source);
				window.toast(strings.success, 3000);
			} catch (err) {
				console.error(err);
				window.toast(helpers.errorMessage(err), 3000);
			}
			return;
		}

		plugin(
			{ id },
			() => {
				if (!$explore.collapsed) {
					$explore.ontoggle();
				}
				if (!$installed.collapsed) {
					$installed.ontoggle();
				}
			},
			() => {
				if (!$explore.collapsed) {
					$explore.ontoggle();
				}
				if (!$installed.collapsed) {
					$installed.ontoggle();
				}
			},
		);
	};

	return $el;
}

async function uninstall(id) {
	try {
		const pluginDir = Url.join(PLUGIN_DIR, id);
		const state = await InstallState.new(id);
		await Promise.all([
			fsOperation(pluginDir).delete(),
			state.delete(state.storeUrl),
		]);
		const pluginMainScript = document.getElementById(`${id}-mainScript`);
		if (pluginMainScript) document.head.removeChild(pluginMainScript);
		xcoder.unmountPlugin(id);

		const searchInput = container.querySelector('input[name="search-ext"]');
		if (searchInput) {
			searchInput.value = "";
			$searchResult.content = "";
			// Reset filter state when clearing search results
			currentFilter = null;
			filterHasMore = true;
			isFilterLoading = false;
			$searchResult.onscroll = null;
			updateHeight($searchResult);
			if ($installed.collapsed) {
				$installed.expand();
			}
		}
	} catch (err) {
		helpers.error(err);
	}
}

async function more_plugin_action(id, pluginName) {
	const disabledMap = settings.value.pluginsDisabled || {};
	const enabled = disabledMap[id] !== true;
	let actions = [];
	const pluginSettings = settings.uiSettings[`plugin-${id}`];

	if (pluginSettings) {
		actions.push(strings.settings);
	}

	actions.push(
		enabled ? strings.disable || "Disable" : strings.enable || "Enable",
	);

	actions.push(strings.uninstall);
	const action = await select("Action", actions);
	if (!action) return;
	switch (action) {
		case strings.settings:
			pluginSettings.setTitle(pluginName);
			pluginSettings.show();
			break;
		case strings.uninstall:
			await uninstall(id);
			if (!$explore.collapsed) {
				$explore.ontoggle();
			}
			if (!$installed.collapsed) {
				$installed.ontoggle();
			}
			break;
		case strings.disable || "Disable":
		// fallthrough
		case strings.enable || "Enable":
			if (enabled) {
				disabledMap[id] = true; // Disabling
			} else {
				delete disabledMap[id]; // Enabling
			}

			settings.update({ pluginsDisabled: disabledMap }, false);

			// INFO: I don't know how to get all loaded plugins(not installed).
			const choice = await select(
				strings.info,
				[
					// { value: "reload_plugins", text: strings["reload_plugins"] || "Reload Plugins" },
					{
						value: "restart_app",
						text: strings["restart_app"] || "Restart App",
					},
					{
						value: "single",
						text: enabled
							? strings["disable_plugin"] || "Disable this Plugin"
							: strings["enable_plugin"] || "Enable this Plugin",
					},
				],
				{
					default: "single",
				},
			);

			// if (choice === "reload_plugins") {
			//      // Unmount all currently loaded plugins before reloading
			//      if (window.xcoder && typeof window.xcoder.getLoadedPluginIds === "function") {
			//              for (const pluginId of window.xcoder.getLoadedPluginIds()) {
			//                      window.xcoder.unmountPlugin(pluginId);
			//              }
			//      }
			//      await window.loadPlugins?.();
			//      window.toast(strings.success);
			// }
			if (choice === "restart_app") {
				location.reload();
			} else if (choice === "single") {
				if (enabled) {
					window.xcoder.unmountPlugin(id);
					window.toast(strings["plugin_disabled"] || "Plugin Disabled");
				} else {
					await loadPlugin(id);
					window.toast(strings["plugin_enabled"] || "Plugin enabled");
				}
				if (!$explore.collapsed) {
					$explore.ontoggle();
				}
				if (!$installed.collapsed) {
					$installed.ontoggle();
				}
			}
			break;
	}
}
