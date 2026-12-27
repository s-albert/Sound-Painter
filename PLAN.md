# Sound Painter: application plan

Status: proposed, not yet approved for implementation.

## Goal

Build a React and TypeScript progressive web app that turns live microphone audio or a locally selected audio file into paintings. Users can paint automatically or draw with a mouse, pen, or touch while the music modulates the brush. They can configure how audio features affect the brush, export an image, and save and reopen projects with individually editable strokes. The app should work on desktop and mobile.

## Scope and assumptions

- Client-only application; no accounts, server, cloud storage, server-side audio uploads, or audio recording in the initial release. Selecting an audio file reads it locally; it is not sent to a server.
- Microphone input is analyzed locally, only after an explicit user action and permission grant. Alternatively, a locally selected audio file plays through the device and is analyzed instead of the microphone. Music playing through a device's speakers may be picked up by its microphone; capturing internal system audio is not part of this plan.
- PNG image export and a portable project-file format are in scope. Browser-local autosave is a convenience, not a substitute for exporting a project file.
- Support current desktop Chromium, Firefox, and Safari, and current Android Chrome and iOS Safari, subject to each browser's microphone, installation, and download capabilities. Test actual target devices before claiming support.
- No fixed visual style, canvas dimensions, or mapping presets have been requested; select sensible initial defaults and make the painting area usable at different screen sizes.

## User experience

1. Open the app and see the canvas, an audio source selector for **Microphone** or **Audio file**, clear source status, and a mode switch for **Automatic** and **Draw**. Explain that audio stays on the device.
2. Start the microphone explicitly, or choose a local audio file and play it. Show permission pending, listening, file playback, stopped, and actionable error states. For files, provide play/pause, seek, and playback position/duration controls. Switching sources stops the previous source without losing the painting.
3. In Automatic mode, the brush moves autonomously based on mapped audio features. In Draw mode, pointer movement controls brush position while audio affects mapped properties. Switching modes preserves the painting.
4. Provide a mapping editor with live feature meters, presets, and per-property mapping rows. Each row selects a feature and provides input range, output range, curve, smoothing, weight, and enable/invert controls. Multiple rows can contribute to one property with an explicit blend mode. Validate ranges and show effective values.
5. Provide clear/new canvas with confirmation when unsaved work exists, undo/redo, and stroke selection. A selected stroke can be deleted or have its appearance and transform edited; edits and deletions are undoable. Clearly distinguish strokes from the canvas background.
6. Export a PNG or save a project file. Open a saved project and continue painting or select and edit its existing strokes. Warn before replacing unsaved work.
7. Keep controls accessible by keyboard and screen reader, with labeled inputs, visible focus, adequate contrast, and touch-friendly targets. Avoid relying on color alone for meters and status.

## Audio and mapping

- Use `getUserMedia` for microphone input and a local media element for selected audio files, with Web Audio API and Meyda for real-time feature extraction from either source. Start or resume the audio context and playback from a user gesture. Route file playback to the audio output, but do not route microphone audio to speakers by default, avoiding feedback.
- Keep the sources mutually exclusive: switching away from the microphone stops its tracks, and switching away from a file pauses playback and disconnects its source. Handle playback pause, seeking, end of file, unsupported formats, and decoding errors explicitly; stop automatic painting while playback is paused or ended and preserve existing marks. Support formats the browser can decode and explain failures rather than promising universal format support.
- Revoke local file object URLs and release media resources when replaced or no longer needed. Do not embed the audio file in project files or autosave; after a reload or reopening a project, prompt the user to reselect a file to resume file-driven painting.
- Begin with a small, measurable feature set: RMS, spectral centroid, spectral flatness, and zero-crossing rate. Assess spectral flux as an additional feature only after checking behavior in the selected Meyda version. These are sound descriptors, not guaranteed pitch, beat, or emotion detection.
- Show the raw or normalized live values. Normalize each feature with explicit configurable input bounds; clamp to 0-1, apply an optional invert and response curve, then time-based smoothing. Combine weighted contributions with a documented blend mode and clamp to each property's valid output range. Define deterministic behavior for disabled mappings, zero total weight, and invalid input.
- Map features to brush size, opacity, hue, movement speed, and turning rate. In Draw mode, pointer position takes precedence over automatic motion; audio may still modulate brush appearance. Offer reasonable presets and editable defaults.
- Gate automatic drawing below a configurable silence threshold so ambient noise does not create marks indefinitely. Preserve the current picture if audio stops, a file ends, permission is revoked, the device disconnects, or the app is backgrounded; show the state and permit a deliberate restart.
- Use an audio analyzer lifecycle independent of React rendering. Extract only enabled features, keep the latest feature values in a mutable engine, and render on `requestAnimationFrame` rather than triggering React renders for every audio frame. Throttle UI meters separately. Stop tracks, disconnect nodes, cancel animation, and close or suspend the audio context when appropriate.
- Meyda's documented feature ranges vary and some are unbounded; do not assume all values are already normalized. Test and calibrate defaults with representative audio and microphones.

## Canvas and editable project model

- Use Canvas 2D for a responsive drawing surface. Keep a fixed logical document coordinate space independent of display size and device pixel ratio. Transform pointer coordinates to document space; resizing the viewport must not alter stored geometry or erase work.
- Store each manual gesture as a stroke. Divide continuous automatic painting into bounded, selectable strokes at defined intervals or when painting pauses; the segmentation must be visible and predictable enough to edit. Each stroke contains an ID, ordered point samples and resolved brush attributes, plus editable appearance/transform overrides.
- Store resolved sample values rather than requiring microphone audio to replay a project. If brush rendering uses randomness, store the random seed or generated geometry so reopening and exporting reproduce the same picture. Redraw deterministically from the model after edits, undo/redo, import, and resize.
- Implement selection via hit-testing against stored geometry and brush width; support overlap, touch, and zoom. Define selected-stroke operations at minimum as move, scale/rotate, recolor, opacity/size adjustment, and delete. The audio mappings configure future marks; changing mappings must not unexpectedly rewrite old strokes.
- Keep rendering responsive for long sessions: sample and simplify points within a bounded visual error, group automatic strokes, use cached raster layers or checkpoints for redraw, and establish/document practical size and duration limits. Warn before reaching limits rather than silently dropping work. Avoid retaining unbounded per-frame histories.
- Export the document at its defined pixel dimensions, not merely the currently visible viewport. Include the selected background in PNG output; report export failures and account for mobile download/share differences.

## Project persistence

- Use a versioned project file containing canvas dimensions/background, ordered strokes and sample data, stroke overrides, brush settings, mapping settings, and relevant rendering version/seed. Include no microphone samples, recordings, or selected audio files.
- On open, validate the entire file, schema version, allowed values, and size limits before replacing the current document. Explain malformed, unsupported, or oversized files without destroying current work. Plan migration or a clear unsupported-version error for future versions.
- Store the current project and settings locally in IndexedDB with explicit save state and quota/error handling. Restore on reload when possible; offer export because browser storage can be cleared or evicted. Do not silently overwrite an imported or unsaved project.
- Test export/import round trips for visual and editable equivalence, including ordering, background, settings, and individual stroke edits.

## Architecture and PWA

- Scaffold with Vite, React, and TypeScript. Keep the audio lifecycle, feature normalization/mapping, document model, rendering, persistence, and React UI in separate modules with typed interfaces.
- Use a web app manifest, suitable 192px and 512px icons, and a service worker to cache the application shell and required local assets. After the first successful online load, the app should launch and support microphone and local-file painting, project files, and PNG export offline.
- Microphone access and installation require a secure context: HTTPS in deployment or localhost for development. Offline operation does not bypass permission requirements. Describe iOS installation and permission behavior separately, since install prompts and browser capabilities differ.
- Handle service-worker updates deliberately: indicate when an update is ready and avoid reloading over unsaved work. Never cache microphone streams, selected audio files, or project data in service-worker caches.
- Deploy as static HTTPS assets when hosting is chosen; no cloud service is required by the design.

## Implementation phases

1. **Foundation:** scaffold React/TypeScript, responsive accessible layout, PWA manifest/service worker, and build/test scripts.
2. **Audio:** implement microphone and local-file source selection, file playback controls, Meyda feature extraction, feature meters, permissions/error states, and cleanup.
3. **Painting:** implement the document model, Canvas 2D renderer, automatic movement, manual pointer drawing, and silence behavior.
4. **Mappings:** implement the typed mapping pipeline, advanced editor, validation, presets, and live feedback.
5. **Editing and persistence:** implement selection, stroke edits, undo/redo, versioned project import/export, and IndexedDB recovery.
6. **Export and hardening:** add PNG export, mobile/desktop compatibility, accessibility, offline/update behavior, performance tuning, and user documentation.

## Verification and acceptance

- Unit-test normalization, clamping, inversion, curves, smoothing, blending, silence gating, coordinate conversion, hit-testing, undo/redo, schema validation, and version handling.
- Feed deterministic synthetic signals or fixture audio through Meyda integration tests: silence, a sine wave, and changed amplitude/spectrum should produce finite, meaningfully different feature values. Check the actual feature conventions and units of the installed Meyda version.
- Browser-test the explicit microphone start/stop flow, permission denial and retry, local file selection and audible playback, pause/seek/end behavior, unsupported files, source switching, both drawing modes, mapping changes, editing individual strokes, import/export, and recovery after reload. Verify file playback does not request microphone access and that reopening a project requires reselecting its audio file. Use simulated audio for repeatability and manually validate with real microphones.
- Verify PNG dimensions and representative pixels, and verify a project reopens with the same stroke count, ordering, appearance, mappings, and editable strokes. Invalid files must leave the existing document intact.
- Test responsive pointer/touch interaction, keyboard controls, high-DPI resizing, offline launch after initial load, update handling, and microphone access on HTTPS/localhost. Manually check desktop and mobile browsers, including real iOS and Android devices where available.
- Profile realistic longer sessions on representative desktop and mobile hardware. Set and document a measurable responsiveness and memory budget based on those measurements before release; show actionable warnings if practical limits are reached.

## References

- [Meyda overview](https://meyda.js.org/)
- [Meyda audio features](https://meyda.js.org/audio-features)
- [Meyda contributing guide](https://meyda.js.org/guides/contributing) (the supplied link describes contributing to Meyda, not its application API)
- [MDN: microphone access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)
- [MDN: making PWAs installable](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable)
