package metadata

import (
	"encoding/base64"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"golang.org/x/text/encoding/htmlindex"
)

type fb2Author struct {
	First    string `xml:"first-name"`
	Middle   string `xml:"middle-name"`
	Last     string `xml:"last-name"`
	Nickname string `xml:"nickname"`
}

type fb2Description struct {
	TitleInfo struct {
		Genres     []string    `xml:"genre"`
		Authors    []fb2Author `xml:"author"`
		Title      string      `xml:"book-title"`
		Annotation struct {
			Inner string `xml:",innerxml"`
		} `xml:"annotation"`
		Lang      string `xml:"lang"`
		Coverpage struct {
			Image struct {
				Href string `xml:"http://www.w3.org/1999/xlink href,attr"`
			} `xml:"image"`
		} `xml:"coverpage"`
		Sequence struct {
			Name   string `xml:"name,attr"`
			Number string `xml:"number,attr"`
		} `xml:"sequence"`
	} `xml:"title-info"`
	PublishInfo struct {
		Publisher string `xml:"publisher"`
	} `xml:"publish-info"`
}

// ParseFB2 reads FictionBook 2 metadata (title-info) and the cover image.
func ParseFB2(p string) (*Metadata, error) {
	f, err := os.Open(p)
	if err != nil {
		return nil, err
	}
	defer func() { _ = f.Close() }()
	return parseFB2(io.LimitReader(f, 256<<20))
}

func parseFB2(r io.Reader) (*Metadata, error) {
	dec := xml.NewDecoder(r)
	dec.Strict = false
	dec.CharsetReader = func(label string, in io.Reader) (io.Reader, error) {
		enc, err := htmlindex.Get(label)
		if err != nil {
			return nil, fmt.Errorf("fb2: charset %q: %w", label, err)
		}
		return enc.NewDecoder().Reader(in), nil
	}
	var (
		desc    *fb2Description
		root    bool
		coverID string
		m       = &Metadata{Format: FormatFB2, Direction: DirLTR}
	)
	for {
		tok, err := dec.Token()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			if desc != nil {
				break // keep what we have from a truncated / sloppy file
			}
			return nil, fmt.Errorf("fb2: %w", err)
		}
		se, ok := tok.(xml.StartElement)
		if !ok {
			continue
		}
		switch se.Name.Local {
		case "FictionBook":
			root = true
		case "description":
			desc = &fb2Description{}
			if err := dec.DecodeElement(desc, &se); err != nil {
				return nil, fmt.Errorf("fb2: description: %w", err)
			}
			ti := desc.TitleInfo
			m.Title, m.Lang, m.Publisher = clean(ti.Title), clean(ti.Lang), clean(desc.PublishInfo.Publisher)
			m.Series, m.SeriesIndex = clean(ti.Sequence.Name), ti.Sequence.Number
			m.Description = clean(stripTags(ti.Annotation.Inner))
			for _, a := range ti.Authors {
				name := strings.Join(strings.Fields(a.First+" "+a.Middle+" "+a.Last), " ")
				if name == "" {
					name = clean(a.Nickname)
				}
				if name != "" {
					m.Authors = append(m.Authors, name)
				}
			}
			for _, g := range ti.Genres {
				if g = clean(g); g != "" {
					m.Subjects = append(m.Subjects, g)
				}
			}
			coverID = strings.TrimPrefix(ti.Coverpage.Image.Href, "#")
			if coverID == "" {
				return m, nil
			}
		case "binary":
			if coverID == "" {
				_ = dec.Skip()
				continue
			}
			var id string
			for _, a := range se.Attr {
				if a.Name.Local == "id" {
					id = a.Value
				}
			}
			if id != coverID {
				_ = dec.Skip()
				continue
			}
			var data string
			if err := dec.DecodeElement(&data, &se); err == nil {
				if img, err := base64.StdEncoding.DecodeString(strings.Join(strings.Fields(data), "")); err == nil {
					if mime := sniffImage(img); mime != "" {
						m.Cover, m.CoverMime = img, mime
					}
				}
			}
			return m, nil
		}
	}
	if !root || desc == nil {
		return nil, errors.New("fb2: not a FictionBook document")
	}
	return m, nil
}
