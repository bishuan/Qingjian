package syncclient

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/url"
	"path"
	"strings"

	"github.com/bishuan/Qingjian/server/internal/api"
)

// Book files (the desktop's connection mode moves them on request): the
// server's shelf with content hashes, a book's original file, an upload.

// Book is a book on a server's shelf.
type Book = api.Book

// Books lists the shelf of the signed-in user.
func (c *Client) Books(ctx context.Context) ([]Book, error) {
	var out struct {
		Books []Book `json:"books"`
	}
	if err := c.do(ctx, http.MethodGet, "/api/books", nil, &out); err != nil {
		return nil, err
	}
	return out.Books, nil
}

// Progress is called while a file moves: bytes so far and the total (-1:
// unknown).
type Progress func(done, total int64)

type countWriter struct {
	w     io.Writer
	done  int64
	total int64
	on    Progress
}

func (c *countWriter) Write(p []byte) (int, error) {
	n, err := c.w.Write(p)
	c.done += int64(n)
	if c.on != nil {
		c.on(c.done, c.total)
	}
	return n, err
}

// Download writes the original file of book id to w and returns its file
// name (from Content-Disposition; empty when the server gives none).
func (c *Client) Download(ctx context.Context, id string, w io.Writer, on Progress) (string, error) {
	req, err := c.request(ctx, http.MethodGet, "/api/books/"+url.PathEscape(id)+"/file?original=true", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "*/*")
	res, err := c.http().Do(req)
	if err != nil {
		return "", err
	}
	defer func() { _ = res.Body.Close() }()
	if res.StatusCode == http.StatusUnauthorized {
		return "", ErrUnauthorized
	}
	if res.StatusCode != http.StatusOK {
		return "", httpError(res)
	}
	cw := &countWriter{w: w, total: res.ContentLength, on: on}
	if _, err := io.Copy(cw, res.Body); err != nil {
		return "", err
	}
	if res.ContentLength >= 0 && cw.done != res.ContentLength {
		return "", fmt.Errorf("syncclient: download cut short (%d of %d bytes)", cw.done, res.ContentLength)
	}
	return dispositionName(res.Header.Get("Content-Disposition")), nil
}

func dispositionName(h string) string {
	_, params, err := mime.ParseMediaType(h)
	if err != nil {
		return ""
	}
	name := params["filename"] // mime decodes filename*=UTF-8''… into filename
	name = path.Base(strings.ReplaceAll(name, "\\", "/"))
	if name == "." || name == "/" {
		return ""
	}
	return name
}

// UploadResult is the server's answer to an upload: created, or exists
// when the same content was already on its shelf.
type UploadResult struct {
	Status string         `json:"status"`
	Book   api.BookDetail `json:"book"`
}

// Upload sends a book file (size bytes from r) to the server's shelf,
// streamed: nothing is held in memory.
func (c *Client) Upload(ctx context.Context, name string, r io.Reader, size int64, on Progress) (*UploadResult, error) {
	pr, pw := io.Pipe()
	mw := multipart.NewWriter(pw)
	go func() {
		part, err := mw.CreateFormFile("file", name)
		if err == nil {
			cr := &countWriter{w: part, total: size, on: on}
			_, err = io.Copy(cr, r)
		}
		if err == nil {
			err = mw.Close()
		}
		_ = pw.CloseWithError(err)
	}()
	req, err := c.request(ctx, http.MethodPost, "/api/books/upload", nil)
	if err != nil {
		_ = pr.Close()
		return nil, err
	}
	req.Body = pr
	req.Header.Set("Content-Type", mw.FormDataContentType())
	res, err := c.http().Do(req)
	if err != nil {
		_ = pr.Close()
		return nil, err
	}
	defer func() { _ = res.Body.Close() }()
	_ = pr.Close()
	if res.StatusCode == http.StatusUnauthorized {
		return nil, ErrUnauthorized
	}
	if res.StatusCode != http.StatusOK && res.StatusCode != http.StatusCreated {
		return nil, httpError(res)
	}
	var out UploadResult
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		return nil, err
	}
	return &out, nil
}
