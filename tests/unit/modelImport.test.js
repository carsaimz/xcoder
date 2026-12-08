import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * In-memory fs + real-ish Url stub so the device-folder import flow
 * (findModelFolders / importModelFromFolder) is fully deterministic —
 * no cordova, no storage permissions needed.
 */

/** url → {data, size, dir} backing store shared with the fs stub. */
const files = new Map();

function addDir(url) {
	files.set(url, { data: "", size: 0, dir: true });
}

function addFile(url, data) {
	const bytes =
		typeof data === "string"
			? new TextEncoder().encode(data).byteLength
			: (data?.byteLength ?? 0);
	files.set(url, { data, size: bytes, dir: false });
}

vi.mock("fileSystem", () => ({
	default: vi.fn((url) => ({
		exists: async () => files.has(url),
		lsDir: async () => {
			const prefix = url.endsWith("/") ? url : `${url}/`;
			const out = [];
			for (const key of files.keys()) {
				if (!key.startsWith(prefix)) continue;
				const rest = key.slice(prefix.length);
				if (!rest || rest.includes("/")) continue;
				const entry = files.get(key);
				out.push({
					name: rest,
					url: key,
					isDirectory: !!entry.dir,
					isFile: !entry.dir,
				});
			}
			return out;
		},
		readFile: async () => files.get(url)?.data ?? "",
		stat: async () => ({ size: files.get(url)?.size || 0 }),
		writeFile: async (data) => {
			// strict like real internalFs: getFile({create:false}) rejects
			// with NOT_FOUND_ERR when the file is missing
			if (!files.has(url)) {
				throw Object.assign(new Error("Path not found"), { code: 1 });
			}
			const bytes =
				typeof data === "string"
					? new TextEncoder().encode(data).byteLength
					: (data?.byteLength ?? 0);
			files.set(url, { data, size: bytes, dir: false });
			return url;
		},
		createDirectory: async (name) => {
			// strict like cordova-plugin-file: the PARENT must exist
			if (!files.has(url) || !files.get(url)?.dir) {
				throw new Error("Path does not exist");
			}
			const child = `${url}/${name}`;
			files.set(child, { data: "", size: 0, dir: true });
			return child;
		},
		createFile: async (name, data) => {
			const child = `${url}/${name}`;
			const bytes =
				typeof data === "string"
					? new TextEncoder().encode(data).byteLength
					: (data?.byteLength ?? 0);
			files.set(child, { data, size: bytes, dir: false });
			return child;
		},
	})),
}));

vi.mock("utils/Url", () => ({
	default: {
		join: (...parts) => parts.filter(Boolean).join("/"),
		dirname: (value) => value.split("/").slice(0, -1).join("/"),
		basename: (value) => String(value).replace(/\/+$/, "").split("/").pop(),
	},
}));

globalThis.DATA_STORAGE = "file:///data/xcoder";

let modelImport;
let customModels;

beforeEach(async () => {
	files.clear();
	// the app storage root exists by the time imports run (main.js)
	addDir(globalThis.DATA_STORAGE);
	vi.resetModules();
	modelImport = await import("lib/ai/modelImport");
	customModels = await import("lib/ai/customModels");
});

describe("findModelFolders — device memory scan", () => {
	it("treats the picked folder itself as the model when it holds config.json", async () => {
		addDir("/phone/my-model");
		addDir("/phone/my-model/onnx");
		addFile("/phone/my-model/config.json", JSON.stringify({ model_type: "bloom" }));
		addFile("/phone/my-model/onnx/model.onnx", "onnx");
		const folders = await modelImport.findModelFolders("/phone/my-model");
		expect(folders).toEqual([{ url: "/phone/my-model", name: "my-model" }]);
	});

	it("finds nested model folders and skips .git / node_modules", async () => {
		addDir("/phone/Download/my-model");
		addFile("/phone/Download/my-model/config.json", "{}");
		addDir("/phone/Download/node_modules/pkg");
		addFile("/phone/Download/node_modules/pkg/config.json", "{}");
		addDir("/phone/Download/.git");
		addFile("/phone/Download/.git/config.json", "{}");
		const folders = await modelImport.findModelFolders("/phone/Download");
		expect(folders).toEqual([{ url: "/phone/Download/my-model", name: "my-model" }]);
	});

	it("returns nothing when no config.json exists within depth 3", async () => {
		addDir("/phone/Download/deep/a/b");
		addFile("/phone/Download/deep/a/b/config.json", "{}");
		const folders = await modelImport.findModelFolders("/phone/Download");
		expect(folders).toEqual([]);
	});
});

describe("importModelFromFolder — device files into the model store", () => {
	it("copies every file, writes the manifest and registers the custom model", async () => {
		addDir("/phone/my-model");
		addDir("/phone/my-model/onnx");
		addFile(
			"/phone/my-model/config.json",
			JSON.stringify({ model_type: "bloom", _name_or_path: "my-model" }),
		);
		addFile("/phone/my-model/onnx/model.onnx", "onnxbytes");
		addFile("/phone/my-model/tokenizer.json", "{}");

		const { entry, fileCount } = await modelImport.importModelFromFolder(
			"/phone/my-model",
		);

		expect(fileCount).toBe(3);
		expect(entry.id).toBe("imported-my-model");
		expect(entry.kind).toBe("llm");
		expect(entry.task).toBe("text-generation");
		expect(entry.repo).toBe("imported/imported-my-model");
		expect(entry.custom).toBe(true);
		expect(entry.name).toBe("my-model");

		expect(
			files.has("file:///data/xcoder/xcoder-models/imported-my-model/config.json"),
		).toBe(true);
		expect(
			files.has(
				"file:///data/xcoder/xcoder-models/imported-my-model/onnx/model.onnx",
			),
		).toBe(true);
		expect(
			files.has(
				"file:///data/xcoder/xcoder-models/imported-my-model/tokenizer.json",
			),
		).toBe(true);

		const manifest = JSON.parse(
			files.get(
				"file:///data/xcoder/xcoder-models/imported-my-model/_manifest.json",
			).data,
		);
		expect(manifest.imported).toBe(true);
		expect(Object.keys(manifest.files).sort()).toEqual([
			"config.json",
			"onnx/model.onnx",
			"tokenizer.json",
		]);
		expect(manifest.files["onnx/model.onnx"]).toBe(9); // "onnxbytes"

		await customModels.hydrateCustomModels();
		expect(customModels.getCustomModel(entry.id)?.name).toBe("my-model");
	});

	it("rejects a folder without config.json", async () => {
		addDir("/phone/not-a-model");
		addFile("/phone/not-a-model/readme.txt", "hi");
		await expect(
			modelImport.importModelFromFolder("/phone/not-a-model"),
		).rejects.toThrow(/config\.json/);
	});

	it("detects stt/tts tasks from the config model_type", async () => {
		addDir("/phone/whisper");
		addFile("/phone/whisper/config.json", JSON.stringify({ model_type: "whisper" }));
		const { entry } = await modelImport.importModelFromFolder("/phone/whisper");
		expect(entry.kind).toBe("stt");
		expect(entry.task).toBe("automatic-speech-recognition");
	});

	it("dedups ids with opts.taken", async () => {
		addDir("/phone/my-model");
		addFile("/phone/my-model/config.json", "{}");
		const { entry } = await modelImport.importModelFromFolder("/phone/my-model", {
			taken: [{ id: "imported-my-model" }],
		});
		expect(entry.id).toBe("imported-my-model-2");
	});
});

describe("modelImport — kind/dtype detection", () => {
	it("detects stt/tts/llm kinds", () => {
		expect(modelImport.detectFolderKind({ model_type: "whisper" }, [])).toBe("stt");
		expect(modelImport.detectFolderKind({ model_type: "vits" }, [])).toBe("tts");
		expect(modelImport.detectFolderKind({ model_type: "bloom" }, [])).toBe("llm");
		expect(modelImport.detectFolderKind({}, ["onnx/encoder_model.onnx"])).toBe("stt");
		expect(modelImport.detectFolderKind({}, ["onnx/vocoder.onnx"])).toBe("tts");
	});

	it("detects dtype from onnx file names", () => {
		expect(modelImport.detectFolderDtype(["onnx/model_q4f16.onnx"])).toBe("q4f16");
		expect(modelImport.detectFolderDtype(["onnx/model_q4.onnx"])).toBe("q4");
		expect(modelImport.detectFolderDtype(["onnx/model_quantized.onnx"])).toBe("q8");
		expect(modelImport.detectFolderDtype(["onnx/model.onnx"])).toBe("fp32");
	});
});
