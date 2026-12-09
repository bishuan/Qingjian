// Package imaging decodes, scales and encodes images in pure Go (no CGO), so
// the default binary cross-compiles to every architecture.
package imaging

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	_ "image/gif" // decoders
	"image/jpeg"
	_ "image/png"
	"io"

	xdraw "golang.org/x/image/draw"
	_ "golang.org/x/image/webp"
)

// MaxPixels guards against decompression bombs (about 16k x 16k).
const MaxPixels = 260_000_000

// ErrTooLarge is returned when an image exceeds MaxPixels.
var ErrTooLarge = errTooLarge{}

type errTooLarge struct{}

func (errTooLarge) Error() string { return "imaging: image too large" }

// Decode decodes an image after checking its dimensions.
func Decode(b []byte) (image.Image, string, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil {
		return nil, "", err
	}
	if cfg.Width*cfg.Height > MaxPixels {
		return nil, "", ErrTooLarge
	}
	return image.Decode(bytes.NewReader(b))
}

// FitWidth scales img down so it is at most width pixels wide (never up).
// Catmull-Rom gives sharp line art, which matters for comics.
func FitWidth(img image.Image, width int) image.Image {
	b := img.Bounds()
	if width <= 0 || b.Dx() <= width {
		return img
	}
	h := b.Dy() * width / b.Dx()
	if h < 1 {
		h = 1
	}
	dst := image.NewRGBA(image.Rect(0, 0, width, h))
	xdraw.CatmullRom.Scale(dst, dst.Bounds(), img, b, xdraw.Src, nil)
	return dst
}

// EncodeJPEG writes img as JPEG, flattening transparency onto white.
func EncodeJPEG(w io.Writer, img image.Image, quality int) error {
	if _, opaque := img.(interface{ Opaque() bool }); opaque && !img.(interface{ Opaque() bool }).Opaque() {
		bg := image.NewRGBA(img.Bounds())
		draw.Draw(bg, bg.Bounds(), &image.Uniform{C: color.White}, image.Point{}, draw.Src)
		draw.Draw(bg, bg.Bounds(), img, img.Bounds().Min, draw.Over)
		img = bg
	}
	return jpeg.Encode(w, img, &jpeg.Options{Quality: quality})
}

// Thumbnail decodes b, fits it to width and returns JPEG bytes.
func Thumbnail(b []byte, width, quality int) ([]byte, error) {
	img, _, err := Decode(b)
	if err != nil {
		return nil, err
	}
	var out bytes.Buffer
	if err := EncodeJPEG(&out, FitWidth(img, width), quality); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
