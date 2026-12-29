# Sprite Editor

The **Sprite Editor** tab is [Pixel Pal](https://github.com/jeremyckahn/pixel-pal), a free pixel-art editor, connected to your project. When you save a sprite, every map and event using it updates **immediately**, with no reload and no export step.

## Opening a sprite

1. Add the image to your project (see [Assets](assets.md)), or use one already there such as the default tileset `img/tilesets/basic.png`.
2. **Double-click** the `.png` or `.piskel` file in the Assets browser. The editor switches to the **Sprite Editor** tab and loads it. Or go to the **Sprite Editor** tab: until something is open, it shows every sprite in the project, and one click opens it.

The toolbar above the editor shows which file is open.

Each frame can be at most 1024×1024 pixels. A larger image is refused with a message and is left unchanged.

If the sprite you were drawing has changes you have not saved to the project, opening another one asks first: **Save it**, or **Discard it**. To go on drawing instead, double-click the first sprite again.

## Starting a new sprite

Click **New sprite** on the **Sprite Editor** tab (once a sprite is open, it is the **+** button in the toolbar) and fill in:

- **Name**: the file's name, without an extension. Spaces and special characters become `_`; the file it will create is shown below.
- **Kind**: decides the folder and suggests a size based on the current map's tile size.

  | Kind            | Folder            | Suggested size                                                                  |
  | --------------- | ----------------- | ------------------------------------------------------------------------------- |
  | Character sheet | `img/characters/` | 3 × 4 tiles, for [walking](#character-sheets-draw-the-whole-sheet-as-one-frame) |
  | Tileset image   | `img/tilesets/`   | 8 × 8 tiles                                                                     |
  | Picture         | `img/pictures/`   | 128 × 128 pixels                                                                |

- **Width** and **Height** in pixels, from 1 to 1024.

**Create** adds an empty, transparent picture to the project and opens it. A name that is already used in that folder is refused, so a new sprite never replaces an old one. Like any added file, it cannot be removed with Undo.

## Drawing

Pixel Pal has a pen, eraser, fill, line, rectangle, ellipse, shading and dithering tools, selections, mirror drawing, colour palettes, layers with opacity, and animation frames. It works with a mouse, a stylus or fingers. Press **?** while drawing (or choose **Keyboard and gestures** in its menu) for every shortcut.

Undo and redo inside the sprite editor belong to the sprite: they do not touch your map edits. Keyboard shortcuts go to the sprite once you have clicked in the sprite editor, and back to the rest of the app when you click outside it.

## Saving

Click **Save to project** above the editor, or press **Ctrl+S** (**Cmd+S** on a Mac) while drawing. This writes two files next to each other:

| File            | Contents                                                                                                                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<name>.png`    | The finished picture. All animation frames are laid out **side by side, left to right** in one image; layers are flattened. Hidden layers and skipped frames are left out. |
| `<name>.piskel` | The editable document with layers and frames intact. Piskel can open it too.                                                                                               |

A message confirms the saved size, such as _"Saved hero.png (48×64) and hero.piskel"_. Pixel Pal's own **Export** button downloads a file (a GIF, for example) and does not change the project.

Reopening the file later loads the `.piskel` if it exists, so layers survive; if only a `.png` exists it opens as a single flat frame.

Saving uses the project's normal asset path, so it counts as an unsaved change until you **File ▸ Save** the project. Sprite saves are **not** part of undo.

You can switch to another tab and come back: your drawing and its undo history stay. The top of the sprite editor shows **Unsaved changes** until you save (on a wide screen). **File ▸ Save** does not include a drawing you have not saved to the project, but the app does warn you before you close the page or replace the project.

## Character sheets: draw the whole sheet as one frame

The engine reads walking animation from a **grid inside one image**: four rows (down, left, right, up) of three poses each (see [Assets](assets.md#character-sheets)). So draw the **whole sheet on one canvas**. For example, with 16×16-pixel characters the canvas is 48 pixels wide (3 poses) and 64 pixels tall (4 directions). Do not use Pixel Pal's animation frames for walking: frames you add become extra columns to the right of the image, which is useful for animations you drive yourself but breaks the walk layout.

## Troubleshooting

- **"The sprite editor could not be loaded"**: part of the app did not download, for example because a new version was published while the page was open. Save your project, then reload the page. If you run the editor from source, see [Troubleshooting and FAQ](troubleshooting-and-faq.md#the-sprite-editor-does-not-load).
- **My sprite did not change on the map**: make sure you clicked **Save to project**. The map redraws as soon as the save completes.
- **It will not open a file**: only `.png` and `.piskel` files can be opened.
