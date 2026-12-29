# 📷 TheDoShoots Photography Portfolio

Explore Timothy Do’s Astronomy, Food, Landscape, Planes, and Wildlife collections. Start at the interactive camera in space, or go straight to the gallery wall to browse the pictures. [Visit TheDoShoots](https://thedoshoots.me)

## Walk through the portfolio

### Open the 3D camera

Choose **Explore Portfolio** to enter the scene. Select **Open Camera** or press **B** to move up to the rear display. Pick a collection on the display, or use **Exit Camera View** to pull back.

![The 3D camera surrounded by orbiting pictures, then a close-up of its rear display with the five collections.](docs/walkthroughs/camera.gif)

### Browse an album and inspect a picture

Choose **Galleries** to open the 2D gallery wall. This walkthrough enters Astronomy, opens a picture from the grid, and uses the information button to reveal its camera settings. Inside an album, **Grid** and **3D** switch how the collection is arranged. [Open the gallery wall](https://thedoshoots.me/?mode=2d)

![The gallery wall opens into the Astronomy grid. Selecting a star field opens the picture viewer, then the details panel shows its exposure settings.](docs/walkthroughs/gallery.gif)

### Navigate with your hands

Open the hand icon at the bottom left and select **One-Hand Tutorial** to watch the gestures alongside a gallery preview. You can also open it from **Settings → Controls → Gestures**. Pinch **Next** to step through the guide, or **Pause Animation** to study a pose.

Hand tracking starts off. Open the hand icon or turn on **Hand Tracking** in **Settings → Controls** to request webcam access. To start tracking on page load, add `?hands=1` to the page URL, or append `&hands=1` to an existing query such as `?mode=2d&hands=1`. The hand icon at the bottom left shows **ON** when tracking is ready. Move one hand to steer the cursor, then hold over a highlighted control for one second to select it. Move away to cancel. Point at an empty top or bottom corner of a scrollable panel to scroll.

Turn on **Settings → Controls → Advanced Gestures** for fingertip aiming, pinch clicks, drags, swipes and zoom. For a quicker click, pinch your thumb and index finger and release. To scroll without pinching, point at an empty top or bottom corner of a scrollable panel. You can steer with small hand movements as well as your index finger. Icons with tooltips show their labels while you point. Hold the pinch and drag to scroll, rotate the 3D scene, or pan a magnified photo. To turn an unzoomed photo, open your hand and sweep it left for next or right for previous. Pause before swiping again. Pinch a text or number field to open the on-screen keyboard.

Point at a photo or scene. Gradually close your hand to zoom in, or open it to zoom out. From a fitted photo, a half-closed hand gives 3× magnification and a full fist gives 5×. Hold your hand still to keep that magnification. Touch your thumb to your middle finger and drag to pan. Two-hand zoom is also available: pinch with each hand and move them apart, together, or sideways. A held drag keeps moving past the screen edge.

Open the menu and choose **Settings → Controls** to choose **Auto (GPU First)**, **GPU**, or **CPU**. Auto falls back to CPU if GPU tracking fails.

The hand icon shows when the MediaPipe Hand Landmarker is downloading. Open **Settings → Controls → Tracking** to see the received bytes and, when the download size is available, the percentage. Once tracking starts, **Tracking Rate** shows how many webcam frames the detector processes per second. **Detection Time** shows the average milliseconds spent detecting hands per processed frame. Both readings update about once a second.

When tracking is active, select the **Recenter Cursor** crosshair beside the hand icon at the bottom left of the homepage. You can also find it in the hand preview and **Settings → Controls**. Hold one hand in a comfortable pointing position for one second. That pose becomes the center of the screen for this tracking session.

If clicking feels unreliable, choose **Calibrate Hand Controls** in the hand preview or in **Settings → Controls**. Rest your wrist, point comfortably toward the center with your thumb apart, then hold a natural thumb–index pinch when prompted. Each pose is captured automatically. The portfolio remembers your resting aim and pinch distance in this browser.

In **Settings → Controls**, the live preview shows your mirrored webcam with the detected hand landmarks. The default camera request is **1920 × 1080 at 30 FPS**. Under **Webcam**, **Active Webcam** shows the resolution and frame rate your camera delivers. Choose a preset or **Custom**, then select **Apply Webcam Settings** to save a different mode for that webcam.

### Explore About Me and the Gear Bag

In the 3D About view, use the section picker or arrow buttons to move through **My Story**, **About Me**, and **Gear Bag**. With hand tracking on, sweep your open hand left over a card for the next section or right for the previous one. Drag vertically while pinching to scroll within a section. Select a camera, lens, or phone, then drag the render to turn it. When the render has keyboard focus, the arrow keys rotate it too. **View Product** opens the manufacturer’s page. [Open About in 3D](https://thedoshoots.me/about.html?mode=3d)

![The About carousel moves through the profile and story to the Gear Bag, where the Sony camera is replaced by a Samyang lens and rotated.](docs/walkthroughs/about-and-gear.gif)

## Settings and TheDoInspector

Open **More** on desktop or **Menu** on mobile, then choose **Settings** for gallery preferences such as Data Saver and fullscreen. **AI Inspector** opens TheDoInspector. Its model controls let you select a model, adjust temperature and maximum generated tokens, and load or unload the model. In **Settings → AI Inspector**, choose **Browser Cache** to download a reusable copy, then click **Load Model**. Choose **Memory Only** to have **Load Model** download directly into RAM for this page. Unloading or leaving the page releases a memory-only model. The inspector shows **Ready** when loading finishes. In chat, `/load` does the same thing and `/unload` releases the model while keeping its files for the next load.

## Build locally

The builder uses Python 3, Git, and the gallery template to generate a static site. From the repository root on macOS or Linux, create a virtual environment, install the dependencies, and build the portfolio.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r requirements.txt
python preparePortfolio.py --watermark
```

Serve the generated `build/` directory with your local web server. Each collection lives under `build/portfolios/<collection>/`, with a gallery page, full-size pictures, thumbnails, and metadata. The gallery template comes from [dotimothy/gallery](https://github.com/dotimothy/gallery).

| Task | Builder arguments |
| --- | --- |
| Build only Astronomy and Wildlife | `--select astronomy wildlife` |
| Refresh pages and scripts after an image build | `--html-only` |
| Use a local gallery template checkout | `--gallery-source ../gallery --html-only` |
| Set output JPEG quality and parallel workers | `--quality 85 --jobs 4` |
| Rebuild generated gallery assets while keeping full-size pictures | `--clean` |

Run `python preparePortfolio.py --help` for all options. Run the unit tests with `python -X utf8 -m unittest discover -s tests`.

### Automatic gallery rebuilds

[Watch Gallery For Changes](https://github.com/dotimothy/photography/actions/workflows/watch-gallery.yml) checks `dotimothy/gallery` on `main` every five minutes. It compares the latest commit with the [revision published with the portfolio](https://thedoshoots.me/gallery-revision.txt). If they differ and no deployment is pending, it starts the existing Pages workflow. Several changes between checks share one rebuild. A failed deployment leaves the published revision unchanged so the next check can retry.

Use **Run Workflow** on the watcher to check immediately. GitHub can delay scheduled runs or disable them after 60 days of repository inactivity. See [GitHub’s schedule documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule).

### Where to make changes

| Path | Purpose |
| --- | --- |
| `index.html` | The 3D camera, 2D gallery wall, and portfolio settings |
| `about.html` | Profile, About carousel, and Gear Bag |
| `assets/` | Interface styles, browser scripts, and the portfolio picture list |
| `vlm/` | TheDoInspector interface and model integration |
| `preparePortfolio.py`, `modules/` | Gallery generation, image processing, and metadata |

To change an album’s 3D shape, edit `GALLERY_SHAPE_EMOJIS` in `preparePortfolio.py`. Each entry sets the shape independently of the album title emoji. Removing an entry uses the template’s default sphere. The 2D layout stays a grid.

## License and contact

Photographs © 2026 Timothy Do are licensed under **CC BY-NC-ND 4.0**. The source code uses the **MIT License**. [Read the licenses](LICENSE)

Get in touch with Timothy Do through the [portfolio contact page](https://thedoshoots.me/contact.html) or [@dotimothy on GitHub](https://github.com/dotimothy).
