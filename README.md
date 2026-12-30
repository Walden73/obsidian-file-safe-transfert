<img src="https://raw.githubusercontent.com/Walden73/obsidian-file-safe-transfert/HEAD/.github/readme/icon.png" width="112" alt="File Safe Transfert">

# File Safe Transfert

![File Safe Transfert – démo](https://raw.githubusercontent.com/Walden73/obsidian-file-safe-transfert/HEAD/.github/readme/demo.gif)

## English

Move or copy notes and folders from one Obsidian vault to another with a simple right-click. Folders are transferred with all their content (subfolders and files included).

- **Version:** 1.1.0
- **Author:** Fluxart Studio — https://www.fluxart.fr
- **Desktop only** (cross-vault access uses the file system)

### Usage

1. Select one or more notes and/or folders in the file explorer (Cmd/Ctrl + click).
2. Right-click, then choose **Safe Transfer** to move, or **Safe Copy** to copy.
3. Choose the destination vault (the current vault is excluded).
4. Browse the destination folder tree (root or any subfolder) and click **Send here** / **Copy here** (or click directly on a leaf folder).
5. The action is immediate, with a confirmation notice.

### Safety

- The write is verified at the destination before the source is deleted (move).
- Name collision → `Note (1).md`, `Note (2).md`…
- Moved sources go to the Obsidian trash (recoverable). A copy leaves the original untouched.
- `.obsidian`, `.trash` and hidden folders are excluded.

### Manual installation

1. Copy `manifest.json` and `main.js` into `<your-vault>/.obsidian/plugins/file-safe-transfert/`.
2. Obsidian → Settings → Community plugins → enable **File Safe Transfert**.

### Development

```bash
npm install
npm run dev      # watch
npm run build    # production build
npm test         # unit & integration tests
```

### License

MIT — see `LICENSE`.

---

## Français

Déplace ou copie des notes et dossiers d'un coffre Obsidian à l'autre par un simple clic droit. Les dossiers sont transférés avec tout leur contenu (sous-dossiers et fichiers inclus).

- **Version :** 1.1.0
- **Auteur :** Fluxart Studio — https://www.fluxart.fr
- **Desktop uniquement** (l'accès inter-coffres utilise le système de fichiers)

### Utilisation

1. Sélectionnez une ou plusieurs notes et/ou dossiers dans l'explorateur (Cmd/Ctrl + clic).
2. Clic droit, puis **Safe Transfert** pour déplacer, ou **Safe Copie** pour copier.
3. Choisissez le coffre de destination (le coffre courant est exclu).
4. Parcourez l'arborescence de destination (racine ou n'importe quel sous-dossier) puis cliquez sur **Envoyer ici** / **Copier ici** (ou directement sur un dossier sans sous-dossiers).
5. L'action est immédiate, avec une notification de confirmation.

### Sécurité

- L'écriture est vérifiée côté destination avant suppression de la source (déplacement).
- Collision de nom → `Note (1).md`, `Note (2).md`…
- Les sources déplacées vont dans la corbeille Obsidian (récupérable). Une copie laisse l'original intact.
- `.obsidian`, `.trash` et dossiers cachés exclus.

### Installation manuelle

1. Copiez `manifest.json` et `main.js` dans `<votre-coffre>/.obsidian/plugins/file-safe-transfert/`.
2. Obsidian → Paramètres → Extensions tierces → activez **File Safe Transfert**.

### Développement

```bash
npm install
npm run dev      # watch
npm run build    # build de production
npm test         # tests unitaires et d'intégration
```

### Licence

MIT — voir `LICENSE`.
