package upload

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/bishuan/Qingjian/server/internal/db"
	"github.com/bishuan/Qingjian/server/internal/library"
	"github.com/bishuan/Qingjian/server/internal/metadata"
	"github.com/bishuan/Qingjian/server/internal/store"
)

func newImporter(t *testing.T) (*Importer, *store.Store) {
	t.Helper()
	d, err := db.Open(context.Background(), filepath.Join(t.TempDir(), "db.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	st := store.New(d)
	mgr := library.NewManager(st, library.NewScanner(st, t.TempDir(), nil), nil, library.Options{})
	return NewImporter(st, mgr, t.TempDir(), 1<<30, nil), st
}

func epub(t *testing.T, title string) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := metadata.BuildEPUB(&b, metadata.EPUBSpec{Title: title, Lang: "zh",
		Sections: []metadata.TextSection{{Title: "一", Paras: []string{title}}}}); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func TestChangingImportLocationMovesImportedBooks(t *testing.T) {
	im, st := newImporter(t)
	ctx := context.Background()
	res, err := im.Import(ctx, "甲.epub", bytes.NewReader(epub(t, "甲")))
	if err != nil {
		t.Fatal(err)
	}
	id := res.Book.ID
	old := im.DefaultPath()

	// An empty folder chosen as the import location: the book moves there,
	// the default library and its folder go.
	dst := t.TempDir()
	mv, err := im.SetTargetPath(ctx, dst)
	if err != nil || mv.Moved != 1 || mv.Failed != 0 || !mv.Removed {
		t.Fatalf("move %+v %v", mv, err)
	}
	b, err := st.BookByID(ctx, id)
	if err != nil || b.Missing || filepath.Clean(b.LibraryDir) != filepath.Clean(dst) {
		t.Fatalf("book %+v %v", b, err)
	}
	if _, err := os.Stat(filepath.Join(dst, "甲.epub")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("old default folder left behind")
	}
	if _, err := st.LibraryByPath(ctx, old); err == nil {
		t.Fatal("old default library still registered")
	}

	// New imports go to the new place.
	res, err = im.Import(ctx, "乙.epub", bytes.NewReader(epub(t, "乙")))
	if err != nil || filepath.Clean(res.Library.Path) != filepath.Clean(dst) {
		t.Fatalf("import %+v %v", res, err)
	}

	// Back to the default: the chosen folder was Qingjian's (empty when
	// chosen), so both books come along and it goes too.
	mv, err = im.SetTarget(ctx, "")
	if err != nil || mv.Moved != 2 || !mv.Removed {
		t.Fatalf("back %+v %v", mv, err)
	}
	if _, err := os.Stat(filepath.Join(im.DefaultPath(), "乙.epub")); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(dst); !os.IsNotExist(err) {
		t.Fatal("chosen folder left behind")
	}
}

func TestImportLocationInAFolderWithBooksLeavesThem(t *testing.T) {
	im, st := newImporter(t)
	ctx := context.Background()
	mine := t.TempDir()
	if err := os.WriteFile(filepath.Join(mine, "我的.epub"), epub(t, "我的"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := im.SetTargetPath(ctx, mine); err != nil {
		t.Fatal(err)
	}
	if _, err := im.Import(ctx, "丙.epub", bytes.NewReader(epub(t, "丙"))); err != nil {
		t.Fatal(err)
	}
	// Leaving a folder that already held the user's books moves nothing out of it.
	mv, err := im.SetTarget(ctx, "")
	if err != nil || mv.Moved != 0 {
		t.Fatalf("move %+v %v", mv, err)
	}
	for _, n := range []string{"我的.epub", "丙.epub"} {
		if _, err := os.Stat(filepath.Join(mine, n)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := st.LibraryByPath(ctx, mine); err != nil {
		t.Fatal("the user's library was removed")
	}
}

func TestImportIntoSeriesFolder(t *testing.T) {
	im, st := newImporter(t)
	ctx := context.Background()
	res, err := im.Import(ctx, "第一本.epub", bytes.NewReader(epub(t, "第一本")), Placement{Series: " 青鸾殇 ", Volume: "秦璐/外传"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Book.FilePath != "青鸾殇/秦璐_外传/第一本.epub" {
		t.Fatalf("path %q", res.Book.FilePath)
	}
	if _, err := os.Stat(filepath.Join(im.DefaultPath(), "青鸾殇", "秦璐_外传", "第一本.epub")); err != nil {
		t.Fatal(err)
	}
	if !im.IsImportDir(ctx, res.Book.LibraryDir) {
		t.Fatal("the default library is the import library")
	}
	s, v, ok := SeriesOf(res.Book.FilePath)
	if !ok || s != "青鸾殇" || v != "秦璐_外传" {
		t.Fatalf("series %q %q %v", s, v, ok)
	}
	// Without a volume the book sits right in the series folder; without a
	// series (or one that sanitises to nothing) at the root.
	res, err = im.Import(ctx, "单本.epub", bytes.NewReader(epub(t, "单本")), Placement{Series: "...", Volume: "x"})
	if err != nil || res.Book.FilePath != "单本.epub" {
		t.Fatalf("standalone %+v %v", res, err)
	}
	if _, _, ok := SeriesOf(res.Book.FilePath); ok {
		t.Fatal("a root book is standalone")
	}
	res, err = im.Import(ctx, "第二本.epub", bytes.NewReader(epub(t, "第二本")), Placement{Series: "青鸾殇"})
	if err != nil || res.Book.FilePath != "青鸾殇/第二本.epub" {
		t.Fatalf("series only %+v %v", res, err)
	}
	// Deleting the last book of a volume removes its empty folder.
	b, err := st.BookByID(ctx, res.Book.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := im.mgr.DeleteBook(ctx, b, true); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(im.DefaultPath(), "青鸾殇")); err != nil {
		t.Fatal("the series folder still holds 秦璐_外传")
	}
}

func TestSeriesOfNestedFolders(t *testing.T) {
	s, v, ok := SeriesOf("小说/第一卷/上/第1章.txt")
	if !ok || s != "小说" || v != "第一卷 · 上" {
		t.Fatalf("%q %q %v", s, v, ok)
	}
}
