/*
 * Moteur autonome de transfert de fichiers et dossiers entre coffres Obsidian.
 * Ne dépend pas de l'API Obsidian afin de pouvoir être testé automatiquement.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export type TransferMode = "move" | "copy";

export interface DestVault {
	name: string;
	path: string;
}

export interface SelectionEntry {
	kind: "file" | "folder";
	path: string;
}

export interface FileTransferOptions {
	srcAbs: string;
	fileName: string;
	destVaultPath: string;
	destFolder: string;
	mode: TransferMode;
	french: boolean;
	removeSource?: () => Promise<void>;
}

export interface FolderTransferOptions {
	srcAbs: string;
	folderName: string;
	destVaultPath: string;
	destFolder: string;
	mode: TransferMode;
	french: boolean;
	removeSource?: () => Promise<void>;
}

export function isHiddenName(name: string): boolean {
	return name.startsWith(".");
}

export interface VersionUpdateCheck {
	updated: boolean;
	previousVersion: string | null;
	currentVersion: string;
}

/**
 * Compare la dernière version mémorisée avec la version actuellement chargée.
 * Lors d'une toute première installation (aucune version précédente), on ne signale pas de mise à jour.
 */
export function checkVersionUpdate(
	previousVersion: string | null | undefined,
	currentVersion: string
): VersionUpdateCheck {
	const prev = previousVersion?.trim() || null;
	if (!prev || prev === currentVersion) {
		return { updated: false, previousVersion: prev, currentVersion };
	}
	return { updated: true, previousVersion: prev, currentVersion };
}

export function formatUpdateNotice(previousVersion: string, currentVersion: string, french: boolean): string {
	return french
		? `File Safe Transfert\u00a0: mis à jour vers la v${currentVersion} (depuis la v${previousVersion}).`
		: `File Safe Transfert: updated to v${currentVersion} (from v${previousVersion}).`;
}

export function isPathInside(parentAbs: string, candidateAbs: string): boolean {
	const normParent = path.normalize(parentAbs + path.sep);
	const normCandidate = path.normalize(candidateAbs + path.sep);
	return normCandidate.startsWith(normParent);
}

/**
 * Filtre les fichiers déjà contenus dans un dossier sélectionné afin d'éviter
 * les transferts en double (le dossier complet l'emporte).
 */
export function partitionSelection<T extends SelectionEntry>(items: T[]): {
	files: T[];
	folders: T[];
} {
	const folders = items.filter((item) => item.kind === "folder");
	const folderPaths = new Set(folders.map((folder) => folder.path));

	const files = items.filter((item) => {
		if (item.kind !== "file") return false;
		for (const folderPath of folderPaths) {
			if (item.path === folderPath || item.path.startsWith(folderPath + "/")) {
				return false;
			}
		}
		return true;
	});

	return { files, folders };
}

/**
 * Calcule un chemin de destination libre dans `dir` sans écraser d'existant :
 * - fichier : `Note.md` -> `Note (1).md`, `Note (2).md`…
 * - dossier : `Dossier` -> `Dossier (1)`, `Dossier (2)`…
 */
export function resolveUniquePath(dir: string, name: string, isDir = false): string {
	const ext = isDir ? "" : path.extname(name);
	const base = isDir ? name : path.basename(name, ext);

	let candidate = path.join(dir, name);
	let index = 1;
	while (fs.existsSync(candidate)) {
		candidate = path.join(dir, `${base} (${index})${ext}`);
		index++;
	}
	return candidate;
}

export function getObsidianJsonPath(
	platform: NodeJS.Platform = process.platform,
	homeDir: string = os.homedir(),
	env: NodeJS.ProcessEnv = process.env
): string | null {
	try {
		if (platform === "darwin") {
			return path.join(homeDir, "Library", "Application Support", "obsidian", "obsidian.json");
		}
		if (platform === "win32") {
			const base = env.APPDATA || path.join(homeDir, "AppData", "Roaming");
			return path.join(base, "obsidian", "obsidian.json");
		}
		const xdg = env.XDG_CONFIG_HOME || path.join(homeDir, ".config");
		return path.join(xdg, "obsidian", "obsidian.json");
	} catch {
		return null;
	}
}

export function listOtherVaults(obsidianJsonPath: string | null, currentVaultPath: string): DestVault[] {
	if (!obsidianJsonPath || !fs.existsSync(obsidianJsonPath)) return [];

	try {
		const raw = fs.readFileSync(obsidianJsonPath, "utf-8");
		const json = JSON.parse(raw);
		const dict = json?.vaults ?? {};
		const normalizedCurrent = currentVaultPath ? path.normalize(currentVaultPath) : "";
		const out: DestVault[] = [];

		for (const key of Object.keys(dict)) {
			const vaultPath: string | undefined = dict[key]?.path;
			if (!vaultPath || !fs.existsSync(vaultPath)) continue;
			try {
				if (normalizedCurrent && path.normalize(vaultPath) === normalizedCurrent) continue;
			} catch {
				continue;
			}
			out.push({ name: path.basename(vaultPath) || vaultPath, path: vaultPath });
		}

		out.sort((a, b) => a.name.localeCompare(b.name, "fr"));
		return out;
	} catch (e) {
		console.error("[File Safe Transfert] lecture obsidian.json impossible :", e);
		return [];
	}
}

export function getSubFolders(vaultPath: string, relativePath: string): string[] {
	const abs = relativePath ? path.join(vaultPath, relativePath) : vaultPath;
	try {
		const entries = fs.readdirSync(abs, { withFileTypes: true });
		return entries
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.filter((name) => !isHiddenName(name))
			.sort((a, b) => a.localeCompare(b, "fr"));
	} catch {
		return [];
	}
}

/**
 * Copie ou déplace un fichier unique vers le coffre cible.
 * En mode "move", `removeSource` n'est appelé qu'après l'écriture réussie à destination.
 */
export async function transferFile(options: FileTransferOptions): Promise<string> {
	const { srcAbs, fileName, destVaultPath, destFolder, mode, french, removeSource } = options;

	if (!srcAbs || !fs.existsSync(srcAbs)) {
		throw new Error(french ? "introuvable" : "not found");
	}

	const destDirAbs = destFolder ? path.join(destVaultPath, destFolder) : destVaultPath;
	fs.mkdirSync(destDirAbs, { recursive: true });

	const destAbs = resolveUniquePath(destDirAbs, fileName, false);
	const data = await fs.promises.readFile(srcAbs);
	await fs.promises.writeFile(destAbs, data);

	if (mode === "move" && removeSource) {
		await removeSource();
	}

	return destAbs;
}

/**
 * Copie ou déplace un dossier complet (avec sous-dossiers et fichiers) vers le coffre cible.
 * En mode "move", `removeSource` n'est appelé qu'après la copie complète réussie à destination.
 */
export async function transferFolder(options: FolderTransferOptions): Promise<string> {
	const { srcAbs, folderName, destVaultPath, destFolder, mode, french, removeSource } = options;
	const isCopy = mode === "copy";

	if (isHiddenName(folderName)) {
		throw new Error(
			french
				? `dossier système — ${isCopy ? "copie refusée" : "déplacement refusé"}`
				: `system folder — ${isCopy ? "copy" : "move"} refused`
		);
	}

	if (!srcAbs || !fs.existsSync(srcAbs)) {
		throw new Error(french ? "introuvable" : "not found");
	}

	const stat = await fs.promises.stat(srcAbs);
	if (!stat.isDirectory()) {
		throw new Error(french ? "n'est plus un dossier" : "is no longer a folder");
	}

	const destParentAbs = destFolder ? path.join(destVaultPath, destFolder) : destVaultPath;
	fs.mkdirSync(destParentAbs, { recursive: true });

	const destAbs = resolveUniquePath(destParentAbs, folderName, true);

	if (isPathInside(srcAbs, destAbs)) {
		throw new Error(
			french
				? `destination dans la source — ${isCopy ? "copie refusée" : "déplacement refusé"}`
				: `destination inside source — ${isCopy ? "copy" : "move"} refused`
		);
	}

	await fs.promises.cp(srcAbs, destAbs, { recursive: true });

	if (mode === "move" && removeSource) {
		await removeSource();
	}

	return destAbs;
}
