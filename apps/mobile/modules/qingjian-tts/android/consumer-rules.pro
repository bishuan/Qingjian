# sherpa-onnx: the JNI code reads config fields and builds results by name.
-keep class com.k2fsa.sherpa.onnx.** { *; }
# commons-compress (bzip2 + tar for voice packs) references optional codecs
# the App does not ship.
-dontwarn org.tukaani.xz.**
-dontwarn com.github.luben.zstd.**
-dontwarn org.brotli.dec.**
-dontwarn org.objectweb.asm.**
-dontwarn org.osgi.**
