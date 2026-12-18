/*
 * File Safe Transfert — déplace ou copie notes et dossiers d'un coffre à l'autre.
 * Mécanique : clic droit > Safe Transfert / Safe Copie > Coffre > arborescence (racine + sous-dossiers).
 * Les dossiers sont transférés avec tout leur contenu (sous-dossiers et fichiers inclus).
 * Auteur : FluXart Studio — https://www.fluxart.fr
 */

import * as obsidian from "obsidian";
import { Menu, Notice, Plugin, TAbstractFile, TFile, TFolder } from "obsidian";
import * as path from "path";

import {
	DestVault,
	TransferMode,
	checkVersionUpdate,
	formatUpdateNotice,
	getObsidianJsonPath,
	getSubFolders,
	listOtherVaults,
	partitionSelection,
	transferFile,
	transferFolder,
} from "./transfer-core";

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

interface PluginData {
	lastSeenVersion?: string;
}

export default class FileSafeTransfertPlugin extends Plugin {
	async onload() {
		await this.notifyIfUpdated();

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

	private async notifyIfUpdated() {
		try {
			const data: PluginData = (await this.loadData()) ?? {};
			const currentVersion = this.manifest.version;
			const result = checkVersionUpdate(data.lastSeenVersion, currentVersion);

			if (result.updated && result.previousVersion) {
				new Notice(formatUpdateNotice(result.previousVersion, currentVersion, FR), 8000);
			}

			if (data.lastSeenVersion !== currentVersion) {
				await this.saveData({ ...data, lastSeenVersion: currentVersion });
			}
		} catch (e) {
			console.error("[File Safe Transfert] vérification de version impossible :", e);
		}
	}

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
						new Notice(FR ? "File Safe Transfert\u00a0: aucun autre coffre détecté." : "File Safe Transfert: no other vault found.");
					});
			});
			return;
		}

		this.addTransferMenu(menu, items, vaults, "move", label);
		this.addTransferMenu(menu, items, vaults, "copy", label);
	}

	// Ajoute un menu de transfert (déplacer ou copier) avec l'arborescence destination.
	private addTransferMenu(menu: Menu, items: (TFile | TFolder)[], vaults: DestVault[], mode: TransferMode, label: string) {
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

	// ---------- Transfert (déplacement ou copie) ----------

	private async transferSelection(items: (TFile | TFolder)[], destVault: DestVault, destFolder: string, mode: TransferMode) {
		const isCopy = mode === "copy";
		let transferredFiles = 0;
		let transferredFolders = 0;
		const errors: string[] = [];

		const tagged = items.map((item) => ({
			kind: (item instanceof TFolder ? "folder" : "file") as "file" | "folder",
			path: item.path,
			item,
		}));
		const { files, folders } = partitionSelection(tagged);

		for (const entry of files) {
			const file = entry.item as TFile;
			try {
				const srcAbs = this.getAbsolutePath(file);
				await transferFile({
					srcAbs: srcAbs ?? "",
					fileName: file.name,
					destVaultPath: destVault.path,
					destFolder,
					mode,
					french: FR,
					removeSource: () => this.trashOrDelete(file),
				});
				transferredFiles++;
			} catch (e: any) {
				errors.push(`${file.path} : ${e?.message ?? e}`);
			}
		}

		for (const entry of folders) {
			const folder = entry.item as TFolder;
			try {
				const srcAbs = this.getAbsolutePath(folder);
				await transferFolder({
					srcAbs: srcAbs ?? "",
					folderName: folder.name,
					destVaultPath: destVault.path,
					destFolder,
					mode,
					french: FR,
					removeSource: () => this.trashOrDelete(folder, true),
				});
				transferredFolders++;
			} catch (e: any) {
				errors.push(`${folder.path} : ${e?.message ?? e}`);
			}
		}

		const destLabel = destFolder ? `${destVault.name} / ${destFolder}/` : `${destVault.name} / ${FR ? "Racine" : "Root"}`;
		const parts: string[] = [];
		if (transferredFiles > 0) parts.push(notesLabel(transferredFiles));
		if (transferredFolders > 0) parts.push(foldersLabel(transferredFolders));
		const verb = FR
			? (isCopy ? "copié" : "déplacé") + (transferredFiles + transferredFolders > 1 ? "s" : "")
			: isCopy ? "copied" : "moved";
		const sep = FR ? "\u00a0:" : ":";
		if (parts.length > 0) {
			new Notice(`File Safe Transfert${sep} ${parts.join(" + ")} ${verb} → ${destLabel}`);
		}
		if (errors.length > 0) {
			new Notice(`File Safe Transfert${sep} ${errors.length} ${FR ? "échec(s)" : "failure(s)"} — ${errors[0]}`);
			console.error("[File Safe Transfert] échecs :", errors);
		}
		if (transferredFiles === 0 && transferredFolders === 0 && errors.length === 0) {
			new Notice(FR
				? `File Safe Transfert\u00a0: rien à ${isCopy ? "copier" : "déplacer"}.`
				: `File Safe Transfert: nothing to ${isCopy ? "copy" : "move"}.`);
		}
	}

	private async trashOrDelete(item: TFile | TFolder, force = false) {
		try {
			await this.app.fileManager.trashFile(item);
		} catch {
			await this.app.vault.delete(item, force);
		}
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

	private getOtherVaults(): DestVault[] {
		return listOtherVaults(getObsidianJsonPath(), this.getCurrentVaultPath());
	}

	// Construit récursivement l'arborescence des dossiers destination dans un menu.
	// Un dossier ayant des sous-dossiers devient un élément avec sous-menu ;
	// la première entrée "Envoyer ici" / "Copier ici" cible ce dossier lui-même.
	private addDestinationTree(menu: Menu, vault: DestVault, items: (TFile | TFolder)[], relativePath: string, label: string, mode: TransferMode = "move") {
		const isCopy = mode === "copy";
		const children = getSubFolders(vault.path, relativePath);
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
}
