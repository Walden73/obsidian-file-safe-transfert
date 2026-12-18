import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

import { transferFile, transferFolder } from "../transfer-core.ts";

describe("Tests d'intégration — transferts réels entre deux coffres temporaires", () => {
	let rootTmp: string;
	let vaultA: string;
	let vaultB: string;

	beforeEach(() => {
		rootTmp = fs.mkdtempSync(path.join(os.tmpdir(), "fst-int-"));
		vaultA = path.join(rootTmp, "CoffreA");
		vaultB = path.join(rootTmp, "CoffreB");
		fs.mkdirSync(vaultA, { recursive: true });
		fs.mkdirSync(vaultB, { recursive: true });
	});

	afterEach(() => {
		fs.rmSync(rootTmp, { recursive: true, force: true });
	});

	it("copie une note vers un sous-dossier cible tout en laissant l'original intact", async () => {
		const srcFile = path.join(vaultA, "Idee.md");
		fs.writeFileSync(srcFile, "# Mon idée\nContenu important");

		let trashCalled = false;
		const destAbs = await transferFile({
			srcAbs: srcFile,
			fileName: "Idee.md",
			destVaultPath: vaultB,
			destFolder: "Inbox",
			mode: "copy",
			french: true,
			removeSource: async () => {
				trashCalled = true;
			},
		});

		assert.equal(destAbs, path.join(vaultB, "Inbox", "Idee.md"));
		assert.equal(fs.readFileSync(destAbs, "utf-8"), "# Mon idée\nContenu important");
		assert.equal(fs.existsSync(srcFile), true);
		assert.equal(trashCalled, false);
	});

	it("déplace une note et appelle la mise à la corbeille uniquement après l'écriture réussie", async () => {
		const srcFile = path.join(vaultA, "A-Deplacer.md");
		fs.writeFileSync(srcFile, "Texte à déplacer");

		let destExistedWhenTrashing = false;
		let trashCalled = false;

		const destAbs = await transferFile({
			srcAbs: srcFile,
			fileName: "A-Deplacer.md",
			destVaultPath: vaultB,
			destFolder: "",
			mode: "move",
			french: true,
			removeSource: async () => {
				destExistedWhenTrashing = fs.existsSync(path.join(vaultB, "A-Deplacer.md"));
				trashCalled = true;
				fs.unlinkSync(srcFile);
			},
		});

		assert.equal(destAbs, path.join(vaultB, "A-Deplacer.md"));
		assert.equal(trashCalled, true);
		assert.equal(destExistedWhenTrashing, true);
		assert.equal(fs.existsSync(srcFile), false);
		assert.equal(fs.readFileSync(destAbs, "utf-8"), "Texte à déplacer");
	});

	it("évite tout écrasement lors de deux transferts successifs du même fichier", async () => {
		const srcFile = path.join(vaultA, "Journal.md");
		fs.writeFileSync(srcFile, "Version 1");

		const first = await transferFile({
			srcAbs: srcFile,
			fileName: "Journal.md",
			destVaultPath: vaultB,
			destFolder: "",
			mode: "copy",
			french: true,
		});

		fs.writeFileSync(srcFile, "Version 2");
		const second = await transferFile({
			srcAbs: srcFile,
			fileName: "Journal.md",
			destVaultPath: vaultB,
			destFolder: "",
			mode: "copy",
			french: true,
		});

		assert.equal(path.basename(first), "Journal.md");
		assert.equal(path.basename(second), "Journal (1).md");
		assert.equal(fs.readFileSync(first, "utf-8"), "Version 1");
		assert.equal(fs.readFileSync(second, "utf-8"), "Version 2");
	});

	it("copie un dossier complet avec ses sous-dossiers et fichiers", async () => {
		const srcFolder = path.join(vaultA, "ProjetX");
		fs.mkdirSync(path.join(srcFolder, "Docs"), { recursive: true });
		fs.writeFileSync(path.join(srcFolder, "index.md"), "Accueil");
		fs.writeFileSync(path.join(srcFolder, "Docs", "spec.md"), "Détails");

		const destAbs = await transferFolder({
			srcAbs: srcFolder,
			folderName: "ProjetX",
			destVaultPath: vaultB,
			destFolder: "Archives",
			mode: "copy",
			french: true,
		});

		assert.equal(destAbs, path.join(vaultB, "Archives", "ProjetX"));
		assert.equal(fs.readFileSync(path.join(destAbs, "index.md"), "utf-8"), "Accueil");
		assert.equal(fs.readFileSync(path.join(destAbs, "Docs", "spec.md"), "utf-8"), "Détails");
		assert.equal(fs.existsSync(srcFolder), true);
	});

	it("déplace un dossier complet en créant un nom unique si un dossier homonyme existe déjà", async () => {
		const srcFolder = path.join(vaultA, "Notes");
		fs.mkdirSync(srcFolder, { recursive: true });
		fs.writeFileSync(path.join(srcFolder, "a.md"), "nouveau");

		// Dossier homonyme déjà présent dans le coffre B
		fs.mkdirSync(path.join(vaultB, "Notes"), { recursive: true });
		fs.writeFileSync(path.join(vaultB, "Notes", "ancien.md"), "intact");

		let trashCalled = false;
		const destAbs = await transferFolder({
			srcAbs: srcFolder,
			folderName: "Notes",
			destVaultPath: vaultB,
			destFolder: "",
			mode: "move",
			french: true,
			removeSource: async () => {
				trashCalled = true;
				fs.rmSync(srcFolder, { recursive: true, force: true });
			},
		});

		assert.equal(destAbs, path.join(vaultB, "Notes (1)"));
		assert.equal(trashCalled, true);
		assert.equal(fs.existsSync(srcFolder), false);
		assert.equal(fs.readFileSync(path.join(vaultB, "Notes", "ancien.md"), "utf-8"), "intact");
		assert.equal(fs.readFileSync(path.join(destAbs, "a.md"), "utf-8"), "nouveau");
	});

	it("refuse les dossiers système (.obsidian) en français et en anglais sans rien supprimer", async () => {
		const hidden = path.join(vaultA, ".obsidian");
		fs.mkdirSync(hidden);

		let trashCalled = false;
		await assert.rejects(
			() =>
				transferFolder({
					srcAbs: hidden,
					folderName: ".obsidian",
					destVaultPath: vaultB,
					destFolder: "",
					mode: "move",
					french: true,
					removeSource: async () => {
						trashCalled = true;
					},
				}),
			/dossier système/
		);

		await assert.rejects(
			() =>
				transferFolder({
					srcAbs: hidden,
					folderName: ".obsidian",
					destVaultPath: vaultB,
					destFolder: "",
					mode: "copy",
					french: false,
				}),
			/system folder/
		);

		assert.equal(trashCalled, false);
		assert.equal(fs.existsSync(hidden), true);
	});

	it("refuse de transférer un dossier à l'intérieur de lui-même (coffres imbriqués)", async () => {
		const srcFolder = path.join(vaultA, "Parent");
		const nestedVault = path.join(srcFolder, "SousCoffre");
		fs.mkdirSync(nestedVault, { recursive: true });

		await assert.rejects(
			() =>
				transferFolder({
					srcAbs: srcFolder,
					folderName: "Parent",
					destVaultPath: nestedVault,
					destFolder: "",
					mode: "move",
					french: true,
				}),
			/destination dans la source/
		);
	});
});
