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
