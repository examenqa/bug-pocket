# EXA-208 batch C

The screenshots use a disposable report with synthetic checkout data.

| Screen | What to check |
| --- | --- |
| [Copy from a report](01-copy-image.png) | A single screenshot has no thumbnail strip or navigation arrows. The toast confirms the copy. |
| [Copy from the annotator](02-annotated-copy.png) | The red arrow is included even before saving an annotated copy. |
| [Gallery](03-gallery.png) | The selected thumbnail, preview, caption and counter all refer to screenshot 2. |
| [Full-size viewer](04-viewer.png) | Use the arrow keys to switch screenshots. Use Actual size, zoom and Fit, then Esc to return to the preview. |

## Paste check for Vali

1. Open a report with several screenshots. Select the second one and right-click the preview. Choose **Copy image**.
2. Paste into a Slack draft, a Teams draft and Paint. Check that each paste shows the selected image at full resolution. No need to send the drafts.
3. Open the preview and draw an arrow. With the image focused, press **Ctrl+C**. Paste again and check that the arrow appears at the same position.
4. Press **Shift+F10** or the **Menu** key on the image and choose **Save image as…**. Check the suggested name and compare the saved PNG with the pasted image.

The automated Electron check intercepted the PNG at the clipboard API and compared it with the saved file. These paste checks cover the receiving apps.
