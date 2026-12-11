// Package qjarchive is what the Android module qingjian-archive binds with
// gomobile (android/build.gradle builds the AAR): CBR / CB7 comics repacked
// as ZIP on the phone by the server's own pure-Go archive code
// (server/pkg/comicarchive). Java: io.github.bishuan.qingjian.archive.qjarchive.Qjarchive.
package qjarchive

import "github.com/bishuan/Qingjian/server/pkg/comicarchive"

// ToZip repacks the RAR or 7z archive at src (a file path) as a ZIP at dst
// and returns the number of files. Error messages start with "encrypted:",
// "toolarge:", "unsupported:" or "damaged:".
func ToZip(src, dst string) (int, error) {
	return comicarchive.ToZip(src, dst)
}
