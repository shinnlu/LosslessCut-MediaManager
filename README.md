<div align="center">
  <br>
  <p><img src="src/renderer/src/icon.svg" width="120" alt="LosslessCut-MediaManager" /></p>
  <h1>LosslessCut-MediaManager</h1>
  <p><b>Find any moment in your video collection, and turn the best ones into a highlights video.</b></p>
  <p>A fork of <a href="https://github.com/mifi/lossless-cut">LosslessCut</a> by <a href="https://github.com/mifi">Mikael Finstad (mifi)</a></p>
  <p>English | <a href="README-zh.md">繁體中文</a></p>
  <br>
  <img src="readme-images/media-manager.png" width="900" alt="The media manager, with folders, files, tags and a preview" />
</div>

You know you caught it on camera: that one goal, that one laugh, that one perfect shot. But it's only a few seconds long, buried in one of hundreds of files, and the file names are no help at all.

LosslessCut-MediaManager remembers it for you. Mark the moments you care about, give them a tag like `#goal`, and from then on they're one click away, whichever file they're in. It's all built into LosslessCut, so the moment you find one, you can start cutting, without re-encoding.

## Media manager

### Your whole collection in one window

Choose a folder and browse every video in it, subfolders included. See at a glance how many segments each one has and how they're tagged, with the files you've tagged the most at the top. Click to preview and see the video's tags light up in the tag bar, double click to start cutting. Pause a preview, and the next ones stay paused too, until you press play.

### Search for moments, not files

Click a tag, and every matching segment appears, from all the videos in your folder. Combine tags to narrow the search down or widen it, or search by name. Preview the results right there, or open a video at exactly that moment.

<img src="readme-images/tag-search.png" width="900" alt="Segments from several videos found by their tag" />

### From scattered clips to a highlights video

Check the segments you like, from as many videos as you want, and merge them into one file. Each segment gets its own chapter, so it's easy to jump between them. The merge is lossless too, and works best with videos in the same format: you get a warning if they differ.

<img src="readme-images/merge-highlights.png" width="900" alt="Checked segments from different videos, ready to be merged" />

### Reorganize your files without losing your work

Moved a video to another subfolder, or renamed it? No problem: it's recognized by its content, so its segments and tags are still there.

Rename a video right from the file list, and its pictures and project file are renamed with it. Pictures are found by the code at the start of the name (like `ALD-123` in `ALD-123 Trip.mp4`), even when the rest of their name is different. The first one becomes the cover (`-cover`) and the others are numbered `-1`, `-2`, and so on. You see every change before anything is renamed.

Moving works the same way: cut a video, paste it into another folder, and its pictures and project file move with it.

### Every folder has its own database

The database lives inside the folder you choose, and covers only that folder and its subfolders. Keep family videos and work footage completely separate, with no tags or search results getting mixed up. To switch, just choose another folder.

And because the database travels with the folder, you can move the whole thing to another drive or computer, open it, and carry on where you left off.

> [!TIP]
> Want to search all your videos at once? Choose the top folder that contains them all.

## Tag as you watch

The tags panel sits next to the segment list, with the tags you use the most at the top. One click tags the current segment, and another click removes the tag.

<img src="readme-images/tags-panel.png" width="900" alt="The tags panel next to the segment list, with tags in categories" />

Some tags fit the whole video, like `#japan` or `#2026`. Add them to the video itself, right from the file list or while you're editing, with no segment needed. Then search for `#japan` and `#goal` together to find the goals in your videos from Japan.

When the list grows, sort your tags into categories. Changed your mind about a name? Rename a tag in one video, or in every video in the folder at once.

## More additions

### Clean up a folder of videos

Scan a folder for videos that can't be played natively, and get them all in the batch list, ready to convert. Corrupt files are listed separately, and you can move the files you check to another folder. If you stop a long scan, you can continue it later.

<img src="readme-images/folder-scan.png" width="900" alt="The batch list after a folder scan, with the Problem files tab" />

### Review segments faster

Play your selected segments back to back, and jump between them with the previous/next frame keys. Pause whenever you like: playback picks up where you left off. Leftover segments without an end can be removed all at once.

## Get started

1. [Download the latest version for Windows (x64)](https://github.com/shinnlu/LosslessCut-MediaManager/releases/latest/download/LosslessCut-MediaManager-win-x64.zip), or see [all releases](https://github.com/shinnlu/LosslessCut-MediaManager/releases).
2. Unzip it and run `LosslessCut-MediaManager.exe`. The app isn't code signed, so Windows may show a SmartScreen warning: click **More info**, then **Run anyway**.
3. Open **Media manager** in the menu bar and choose a folder.

There are no ready-made downloads for macOS and Linux yet, so build it from source there: see [CONTRIBUTING.md](CONTRIBUTING.md).

Everything else works like in the original LosslessCut: see its [documentation](https://losslesscut.app/docs).

## Credits and license

- [LosslessCut](https://github.com/mifi/lossless-cut) is made by [Mikael Finstad](https://mifi.no/). If you find it useful, please [support the original author](https://mifi.no/thanks/).
- App icon made by [Dimi Kazak](http://www.flaticon.com/authors/dimi-kazak) from [www.flaticon.com](http://www.flaticon.com), licensed under [CC 3.0 BY](https://creativecommons.org/licenses/by/3.0/).
- The videos in the screenshots are [Big Buck Bunny](https://peach.blender.org/), [Caminandes: Gran Dillama](http://www.caminandes.com/) and [Tears of Steel](https://mango.blender.org/), (CC) Blender Foundation, licensed under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- Licensed under [GPL-2.0-only](LICENSE), like the original.
