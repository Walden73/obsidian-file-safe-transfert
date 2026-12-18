import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import {
	checkVersionUpdate,
	formatUpdateNotice,
	getObsidianJsonPath,
	getSubFolders,
	isHiddenName,
	isPathInside,
	listOtherVaults,
	partitionSelection,
	resolveUniquePath,
} from "../transfer-core.ts";

describe("Tests unitaires — règles métier de File Safe Transfert", () => {
	describe("isHiddenName (dossiers système et cachés)", () => {
		it("détecte .obsidian, .trash et tout nom commençant par un point", () => {
			assert.equal(isHiddenName(".obsidian"), true);
			assert.equal(isHiddenName(".trash"), true);
			assert.equal(isHiddenName(".git"), true);
			assert.equal(isHiddenName(".DS_Store"), true);
		});

		it("accepte les noms normaux", () => {
			assert.equal(isHiddenName("Notes"), false);
			assert.equal(isHiddenName("01 - Projets"), false);
			assert.equal(isHiddenName("archive.2026"), false);
		});
	});

	describe("isPathInside (garde-fou anti-imbrication)", () => {
		it("bloque une destination à l'intérieur de la source", () => {
			assert.equal(isPathInside("/coffres/A/Projet", "/coffres/A/Projet/SousDossier"), true);
			assert.equal(isPathInside("/coffres/A/Projet", "/coffres/A/Projet"), true);
		});

		it("autorise un dossier frère ou un autre coffre (même préfixe de nom)", () => {
			assert.equal(isPathInside("/coffres/A/Projet", "/coffres/A/Projet-bis"), false);
			assert.equal(isPathInside("/coffres/A/Projet", "/coffres/B/Projet"), false);
		});
	});

	describe("partitionSelection (déduplication de la sélection)", () => {
		it("exclut les fichiers déjà situés dans un dossier sélectionné", () => {
			const selection = [
				{ kind: "folder" as const, path: "Projets" },
				{ kind: "file" as const, path: "Projets/note1.md" },
				{ kind: "file" as const, path: "Projets/sous/note2.md" },
				{ kind: "file" as const, path: "Projets-bis/autre.md" },
				{ kind: "file" as const, path: "racine.md" },
			];

			const { files, folders } = partitionSelection(selection);
			assert.deepEqual(
				folders.map((f) => f.path),
				["Projets"]
			);
			assert.deepEqual(
				files.map((f) => f.path),
				["Projets-bis/autre.md", "racine.md"]
			);
		});
	});

	describe("resolveUniquePath (anti-écrasement)", () => {
		it("incrémente les noms de fichiers en préservant l'extension", () => {
			const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fst-unit-file-"));
			try {
				assert.equal(resolveUniquePath(tmp, "Note.md", false), path.join(tmp, "Note.md"));

				fs.writeFileSync(path.join(tmp, "Note.md"), "v0");
				assert.equal(resolveUniquePath(tmp, "Note.md", false), path.join(tmp, "Note (1).md"));

				fs.writeFileSync(path.join(tmp, "Note (1).md"), "v1");
				assert.equal(resolveUniquePath(tmp, "Note.md", false), path.join(tmp, "Note (2).md"));
			} finally {
				fs.rmSync(tmp, { recursive: true, force: true });
			}
		});

		it("incrémente les noms de dossiers (même s'ils contiennent un point)", () => {
			const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fst-unit-dir-"));
			try {
				fs.mkdirSync(path.join(tmp, "v1.0"));
				assert.equal(resolveUniquePath(tmp, "v1.0", true), path.join(tmp, "v1.0 (1)"));

				fs.mkdirSync(path.join(tmp, "v1.0 (1)"));
				assert.equal(resolveUniquePath(tmp, "v1.0", true), path.join(tmp, "v1.0 (2)"));
			} finally {
				fs.rmSync(tmp, { recursive: true, force: true });
			}
		});
	});

	describe("getObsidianJsonPath (détection multi-OS)", () => {
		it("renvoie le bon chemin sur macOS, Windows et Linux", () => {
			assert.equal(
				getObsidianJsonPath("darwin", "/Users/franck", {}),
				path.join("/Users/franck", "Library", "Application Support", "obsidian", "obsidian.json")
			);
			assert.equal(
				getObsidianJsonPath("win32", "C:\\Users\\franck", { APPDATA: "C:\\Users\\franck\\AppData\\Roaming" }),
				path.join("C:\\Users\\franck\\AppData\\Roaming", "obsidian", "obsidian.json")
			);
			assert.equal(
				getObsidianJsonPath("linux", "/home/franck", { XDG_CONFIG_HOME: "/home/franck/.xdg" }),
				path.join("/home/franck/.xdg", "obsidian", "obsidian.json")
			);
		});
	});

	describe("listOtherVaults et getSubFolders", () => {
		it("exclut le coffre courant, les coffres absents et trie les autres par nom", () => {
			const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fst-unit-vaults-"));
			try {
				const vaultCurrent = path.join(tmp, "CoffreActuel");
				const vaultZ = path.join(tmp, "Zeta");
				const vaultA = path.join(tmp, "Alpha");
				const vaultMissing = path.join(tmp, "Introuvable");

				fs.mkdirSync(vaultCurrent);
				fs.mkdirSync(vaultZ);
				fs.mkdirSync(vaultA);

				const jsonPath = path.join(tmp, "obsidian.json");
				fs.writeFileSync(
					jsonPath,
					JSON.stringify({
						vaults: {
							v1: { path: vaultCurrent },
							v2: { path: vaultZ },
							v3: { path: vaultA },
							v4: { path: vaultMissing },
						},
					})
				);

				const others = listOtherVaults(jsonPath, vaultCurrent);
				assert.deepEqual(
					others.map((v) => v.name),
					["Alpha", "Zeta"]
				);
			} finally {
				fs.rmSync(tmp, { recursive: true, force: true });
			}
		});

		it("liste uniquement les sous-dossiers visibles triés alphabétiquement", () => {
			const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fst-unit-sub-"));
			try {
				fs.mkdirSync(path.join(tmp, ".obsidian"));
				fs.mkdirSync(path.join(tmp, ".trash"));
				fs.mkdirSync(path.join(tmp, ".git"));
				fs.mkdirSync(path.join(tmp, "Zebra"));
				fs.mkdirSync(path.join(tmp, "Alpha"));
				fs.writeFileSync(path.join(tmp, "note.md"), "contenu");

				assert.deepEqual(getSubFolders(tmp, ""), ["Alpha", "Zebra"]);
			} finally {
				fs.rmSync(tmp, { recursive: true, force: true });
			}
		});
	});

	describe("checkVersionUpdate et formatUpdateNotice (alerte après mise à jour)", () => {
		it("ne déclenche pas d'alerte lors d'une première installation", () => {
			assert.deepEqual(checkVersionUpdate(undefined, "1.1.0"), {
				updated: false,
				previousVersion: null,
				currentVersion: "1.1.0",
			});
			assert.deepEqual(checkVersionUpdate("", "1.1.0"), {
				updated: false,
				previousVersion: null,
				currentVersion: "1.1.0",
			});
		});

		it("ne déclenche pas d'alerte si la version est identique", () => {
			assert.deepEqual(checkVersionUpdate("1.1.0", "1.1.0"), {
				updated: false,
				previousVersion: "1.1.0",
				currentVersion: "1.1.0",
			});
		});

		it("détecte un changement de version et formate le message en français et en anglais", () => {
			assert.deepEqual(checkVersionUpdate("1.1.0", "1.2.0"), {
				updated: true,
				previousVersion: "1.1.0",
				currentVersion: "1.2.0",
			});
			assert.equal(
				formatUpdateNotice("1.1.0", "1.2.0", true),
				"File Safe Transfert\u00a0: mis à jour vers la v1.2.0 (depuis la v1.1.0)."
			);
			assert.equal(
				formatUpdateNotice("1.1.0", "1.2.0", false),
				"File Safe Transfert: updated to v1.2.0 (from v1.1.0)."
			);
		});
	});
});
