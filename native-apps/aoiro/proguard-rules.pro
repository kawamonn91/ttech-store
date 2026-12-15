-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**
-keepclassmembers class com.ttech.aoiro.data.** {
    *** Companion;
}
-keepclasseswithmembers class com.ttech.aoiro.data.** {
    kotlinx.serialization.KSerializer serializer(...);
}
