/*
 * File Safe Transfert — déplace (pas copie) notes et dossiers d'un coffre à l'autre.
 * Mécanique : clic droit > Safe Transfert > Coffre > arborescence (racine + sous-dossiers). Validation directe.
 * Les dossiers sont déplacés avec tout leur contenu (sous-dossiers et fichiers inclus).
 * Auteur : FluXart Studio — https://www.fluxart.fr
 */

import * as obsidian from "obsidian";
import { Menu, Notice, Plugin, TAbstractFile, TFile, TFolder } from "obsidian";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

// ---------- Langue : français si Obsidian est en français, sinon anglais ----------

function isFrench(): boolean {
	try {
		const fn = (obsidian as any).getLanguage; // Obsidian >= 1.8.7
		const lang: string = typeof fn === "function" ? fn() : (window.localStorage.getItem("language") || "en");
		return lang.toLowerCase().startsWith("fr");
	} catch {
		return false;
	}
}

const FR = isFrench();
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;
const notesLabel = (n: number) => plural(n, "note");
const foldersLabel = (n: number) => plural(n, FR ? "dossier" : "folder");

interface DestVault {
	name: string;
	path: string;
}

export default class FileSafeTransfertPlugin extends Plugin {
	async onload() {
		// 1 élément : fichier OU dossier (explorateur, onglet, lien interne, recherche…)
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile | null) => {
				if (!file) return;
				this.buildMenu(menu, [file]);
			})
		);

		// N éléments : fichiers et/ou dossiers (sélection multiple dans l'explorateur, Obsidian >= 1.3.5)
		this.registerEvent(
			(this.app.workspace as any).on("files-menu", (menu: Menu, files: TAbstractFile[]) => {
				this.buildMenu(menu, files ?? []);
			})
		);
	}

	onunload() {}

	// ---------- Menu ----------

	private buildMenu(menu: Menu, selection: TAbstractFile[]) {
		const files = selection.filter((f): f is TFile => f instanceof TFile);
		const folders = selection.filter((f): f is TFolder => f instanceof TFolder);
		const items: (TFile | TFolder)[] = [...files, ...folders];
		if (items.length === 0) return;

		const vaults = this.getOtherVaults();
		const label =
			items.length === 1
				? items[0].name
				: folders.length > 0 && files.length > 0
					? `${notesLabel(files.length)} + ${foldersLabel(folders.length)}`
					: folders.length > 0
						? foldersLabel(folders.length)
						: notesLabel(files.length);

		if (vaults.length === 0) {
			menu.addItem((item) => {
				item
					.setTitle(FR ? "Safe Transfert — aucun autre coffre" : "Safe Transfer — no other vault")
					.setIcon("arrow-right-left")
					.onClick(() => {
						new Notice(FR ? "File Safe Transfert : aucun autre coffre détecté." : "File Safe Transfert: no other vault found.");
					});
			});
			return;
		}

		this.addTransferMenu(menu, items, vaults, "move", label);
		this.addTransferMenu(menu, items, vaults, "copy", label);
	}

	// Ajoute un menu de transfert (deplacer ou copier) avec l'arborescence destination.
	private addTransferMenu(menu: Menu, items: (TFile | TFolder)[], vaults: DestVault[], mode: "move" | "copy", label: string) {
		const isCopy = mode === "copy";
		menu.addItem((item) => {
			const title = isCopy ? (FR ? "Safe Copie" : "Safe Copy") : (FR ? "Safe Transfert" : "Safe Transfer");
			item.setTitle(`${title} (${items.length}) — ${label.length > 32 ? label.slice(0, 32) + "…" : label}`);
			item.setIcon(isCopy ? "copy" : "arrow-right-left");
			const vaultMenu = (item as any).setSubmenu() as Menu;

			for (const vault of vaults) {
				vaultMenu.addItem((vaultItem) => {
					vaultItem.setTitle(vault.name);
					vaultItem.setIcon("box");
					const destMenu = (vaultItem as any).setSubmenu() as Menu;

					this.addDestinationTree(destMenu, vault, items, "", FR ? "📁 Racine /" : "📁 Root /", mode);
				});
			}
		});
	}

	// ---------- Déplacement réel (pas de copie) ----------

	private async transferSelection(items: (TFile | TFolder)[], destVault: DestVault, destFolder: string, mode: "move" | "copy") {
		const isCopy = mode === "copy";
		let movedFiles = 0;
		let movedFolders = 0;
		const errors: string[] = [];

		// Trie : fichiers d'abord, dossiers ensuite (évite les doubles si un fichier
		// sélectionné se trouve aussi dans un dossier sélectionné : le dossier gagne).
		const folderPaths = new Set(items.filter((i): i is TFolder => i instanceof TFolder).map((f) => f.path));
		const files = items.filter((i): i is TFile => {
			if (!(i instanceof TFile)) return false;
			for (const fp of folderPaths) {
				if (i.path === fp || i.path.startsWith(fp + "/")) return false; // déjà couvert par le dossier
			}
			return true;
		});
		const folders = items.filter((i): i is TFolder => i instanceof TFolder);

		for (const file of files) {
			try {
				if (isCopy) await this.copySingleFile(file, destVault, destFolder);
				else await this.moveSingleFile(file, destVault, destFolder);
				movedFiles++;
			} catch (e: any) {
				errors.push(`${file.path} : ${e?.message ?? e}`);
			}
		}

		for (const folder of folders) {
			try {
				if (isCopy) await this.copySingleFolder(folder, destVault, destFolder);
				else await this.moveSingleFolder(folder, destVault, destFolder);
				movedFolders++;
			} catch (e: any) {
				errors.push(`${folder.path} : ${e?.message ?? e}`);
			}
		}

		const destLabel = destFolder ? `${destVault.name} / ${destFolder}/` : `${destVault.name} / ${FR ? "Racine" : "Root"}`;
		const parts: string[] = [];
		if (movedFiles > 0) parts.push(notesLabel(movedFiles));
		if (movedFolders > 0) parts.push(foldersLabel(movedFolders));
		const verb = FR
			? (isCopy ? "copié" : "déplacé") + (movedFiles + movedFolders > 1 ? "s" : "")
			: isCopy ? "copied" : "moved";
		const sep = FR ? " :" : ":";
		if (parts.length > 0) {
			new Notice(`File Safe Transfert${sep} ${parts.join(" + ")} ${verb} → ${destLabel}`);
		}
		if (errors.length > 0) {
			new Notice(`File Safe Transfert${sep} ${errors.length} ${FR ? "échec(s)" : "failure(s)"} — ${errors[0]}`);
			console.error("[File Safe Transfert] échecs :", errors);
		}
		if (movedFiles === 0 && movedFolders === 0 && errors.length === 0) {
			new Notice(FR
				? `File Safe Transfert : rien à ${isCopy ? "copier" : "déplacer"}.`
				: `File Safe Transfert: nothing to ${isCopy ? "copy" : "move"}.`);
		}
	}

	private async moveSingleFile(file: TFile, destVault: DestVault, destFolder: string) {
		const srcAbs = this.getAbsolutePath(file);
		if (!srcAbs || !fs.existsSync(srcAbs)) {
			throw new Error("introuvable");
		}

		const destDirAbs = destFolder ? path.join(destVault.path, destFolder) : destVault.path;
		fs.mkdirSync(destDirAbs, { recursive: true });

		const destAbs = this.resolveUniquePath(destDirAbs, file.name);
		const data = await fs.promises.readFile(srcAbs);
		await fs.promises.writeFile(destAbs, data);

		// Supprime la source : c'est un DÉPLACEMENT, pas une copie.
		try {
			await this.app.fileManager.trashFile(file);
		} catch {
			await this.app.vault.delete(file);
		}
	}

	private async moveSingleFolder(folder: TFolder, destVault: DestVault, destFolder: string) {
		if (folder.name === ".obsidian" || folder.name === ".trash" || folder.name.startsWith(".")) {
			throw new Error("dossier système — déplacement refusé");
		}
		const srcAbs = this.getAbsolutePath(folder);
		if (!srcAbs || !fs.existsSync(srcAbs)) {
			throw new Error("introuvable");
		}
		const stat = await fs.promises.stat(srcAbs);
		if (!stat.isDirectory()) {
			throw new Error("n'est plus un dossier");
		}

		const destParentAbs = destFolder ? path.join(destVault.path, destFolder) : destVault.path;
		fs.mkdirSync(destParentAbs, { recursive: true });

		const destAbs = this.resolveUniqueDirPath(destParentAbs, folder.name);

		// Garde-fou : refuse si la destination se trouve dans la source
		// (possible uniquement si les coffres sont imbriqués).
		const normSrc = path.normalize(srcAbs + path.sep);
		const normDest = path.normalize(destAbs + path.sep);
		if (normDest.startsWith(normSrc)) {
			throw new Error("destination dans la source — déplacement refusé");
		}

		await this.copyDirRecursive(srcAbs, destAbs);

		// Supprime la source : c'est un DÉPLACEMENT, pas une copie.
		try {
			await this.app.fileManager.trashFile(folder);
		} catch {
			await this.app.vault.delete(folder, true);
		}
	}

	private async copySingleFile(file: TFile, destVault: DestVault, destFolder: string) {
		const srcAbs = this.getAbsolutePath(file);
		if (!srcAbs || !fs.existsSync(srcAbs)) {
			throw new Error("introuvable");
		}

		const destDirAbs = destFolder ? path.join(destVault.path, destFolder) : destVault.path;
		fs.mkdirSync(destDirAbs, { recursive: true });

		const destAbs = this.resolveUniquePath(destDirAbs, file.name);
		const data = await fs.promises.readFile(srcAbs);
		await fs.promises.writeFile(destAbs, data);
		// Copie : la source est conservée.
	}

	private async copySingleFolder(folder: TFolder, destVault: DestVault, destFolder: string) {
		if (folder.name === ".obsidian" || folder.name === ".trash" || folder.name.startsWith(".")) {
			throw new Error("dossier système — copie refusée");
		}
		const srcAbs = this.getAbsolutePath(folder);
		if (!srcAbs || !fs.existsSync(srcAbs)) {
			throw new Error("introuvable");
		}
		const stat = await fs.promises.stat(srcAbs);
		if (!stat.isDirectory()) {
			throw new Error("n'est plus un dossier");
		}

		const destParentAbs = destFolder ? path.join(destVault.path, destFolder) : destVault.path;
		fs.mkdirSync(destParentAbs, { recursive: true });

		const destAbs = this.resolveUniqueDirPath(destParentAbs, folder.name);

		// Garde-fou : refuse si la destination se trouve dans la source
		// (possible uniquement si les coffres sont imbriqués).
		const normSrc = path.normalize(srcAbs + path.sep);
		const normDest = path.normalize(destAbs + path.sep);
		if (normDest.startsWith(normSrc)) {
			throw new Error("destination dans la source — copie refusée");
		}

		await this.copyDirRecursive(srcAbs, destAbs);
		// Copie : la source est conservée.
	}

	private async copyDirRecursive(src: string, dest: string) {
		const cp = (fs.promises as any).cp;
		if (typeof cp === "function") {
			await cp.call(fs.promises, src, dest, { recursive: true });
			return;
		}
		// Repli pour les vieux runtimes sans fs.promises.cp (Node < 16.7).
		await fs.promises.mkdir(dest, { recursive: true });
		const entries = await fs.promises.readdir(src, { withFileTypes: true });
		for (const entry of entries) {
			const s = path.join(src, entry.name);
			const d = path.join(dest, entry.name);
			if (entry.isDirectory()) {
				await this.copyDirRecursive(s, d);
			} else if (entry.isSymbolicLink()) {
				const target = await fs.promises.readlink(s);
				await fs.promises.symlink(target, d);
			} else {
				await fs.promises.copyFile(s, d);
			}
		}
	}

	private resolveUniquePath(dir: string, fileName: string): string {
		const ext = path.extname(fileName);
		const base = path.basename(fileName, ext);
		let candidate = path.join(dir, fileName);
		let i = 1;
		while (fs.existsSync(candidate)) {
			candidate = path.join(dir, `${base} (${i})${ext}`);
			i++;
		}
		return candidate;
	}

	private resolveUniqueDirPath(parentDir: string, dirName: string): string {
		let candidate = path.join(parentDir, dirName);
		let i = 1;
		while (fs.existsSync(candidate)) {
			candidate = path.join(parentDir, `${dirName} (${i})`);
			i++;
		}
		return candidate;
	}

	private getAbsolutePath(item: TAbstractFile): string | null {
		const adapter = this.app.vault.adapter as any;
		if (typeof adapter.getFullPath === "function") {
			return adapter.getFullPath(item.path);
		}
		if (typeof adapter.getBasePath === "function") {
			return path.join(adapter.getBasePath(), item.path);
		}
		return null;
	}

	// ---------- Coffres & dossiers ----------

	private getCurrentVaultPath(): string {
		const adapter = this.app.vault.adapter as any;
		if (typeof adapter.getBasePath === "function") return path.normalize(adapter.getBasePath());
		if (typeof adapter.getFullPath === "function") return path.normalize(adapter.getFullPath("."));
		return "";
	}

	private getObsidianJsonPath(): string | null {
		try {
			if (process.platform === "darwin") {
				return path.join(os.homedir(), "Library", "Application Support", "obsidian", "obsidian.json");
			}
			if (process.platform === "win32") {
				const base = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
				return path.join(base, "obsidian", "obsidian.json");
			}
			// linux + autres unix
			const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
			return path.join(xdg, "obsidian", "obsidian.json");
		} catch {
			return null;
		}
	}

	private getOtherVaults(): DestVault[] {
		const current = this.getCurrentVaultPath();
		const jsonPath = this.getObsidianJsonPath();
		if (!jsonPath || !fs.existsSync(jsonPath)) return [];

		try {
			const raw = fs.readFileSync(jsonPath, "utf-8");
			const json = JSON.parse(raw);
			const dict = json?.vaults ?? {};
			const out: DestVault[] = [];

			for (const key of Object.keys(dict)) {
				const p: string | undefined = dict[key]?.path;
				if (!p) continue;
				if (!fs.existsSync(p)) continue;
				try {
					if (current && path.normalize(p) === current) continue; // exclut le coffre courant
				} catch {
					continue;
				}
				out.push({ name: path.basename(p) || p, path: p });
			}

			out.sort((a, b) => a.name.localeCompare(b.name, "fr"));
			return out;
		} catch (e) {
			console.error("[File Safe Transfert] lecture obsidian.json impossible :", e);
			return [];
		}
	}

	// Construit recursivement l'arborescence des dossiers destination dans un menu.
	// Un dossier ayant des sous-dossiers devient un element avec sous-menu ;
	// la premiere entree "Envoyer ici" deplace vers ce dossier lui-meme.
	private addDestinationTree(menu: Menu, vault: DestVault, items: (TFile | TFolder)[], relativePath: string, label: string, mode: "move" | "copy" = "move") {
		const isCopy = mode === "copy";
		const children = this.getSubFolders(vault.path, relativePath);
		if (children.length === 0) {
			menu.addItem((destItem) => {
				destItem
					.setTitle(label)
					.setIcon(relativePath === "" ? "home" : "folder")
					.onClick(async () => {
						await this.transferSelection(items, vault, relativePath, mode);
					});
			});
			return;
		}
		menu.addItem((destItem) => {
			destItem
				.setTitle(label)
				.setIcon(relativePath === "" ? "home" : "folder");
			const subMenu = (destItem as any).setSubmenu() as Menu;
			subMenu.addItem((hereItem) => {
				hereItem
					.setTitle(
						relativePath === ""
							? isCopy ? (FR ? "📋 Copier à la racine" : "📋 Copy to root") : (FR ? "📁 Envoyer à la racine" : "📁 Send to root")
							: isCopy ? (FR ? "📋 Copier ici" : "📋 Copy here") : (FR ? "📁 Envoyer ici" : "📁 Send here")
					)
					.setIcon("check")
					.onClick(async () => {
						await this.transferSelection(items, vault, relativePath, mode);
					});
			});
			subMenu.addSeparator();
			for (const child of children) {
				const childRel = relativePath ? `${relativePath}/${child}` : child;
				this.addDestinationTree(subMenu, vault, items, childRel, `📁 ${child}/`, mode);
			}
		});
	}

	private getSubFolders(vaultPath: string, relativePath: string): string[] {
		const abs = relativePath ? path.join(vaultPath, relativePath) : vaultPath;
		try {
			const entries = fs.readdirSync(abs, { withFileTypes: true });
			return entries
				.filter((e) => e.isDirectory())
				.map((e) => e.name)
				.filter((n) => n !== ".obsidian" && n !== ".trash" && !n.startsWith("."))
				.sort((a, b) => a.localeCompare(b, "fr"));
		} catch {
			return [];
		}
	}
}
