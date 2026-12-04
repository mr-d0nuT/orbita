import javax.inject.Inject

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// La interfaz es la web del repo: se copia tal cual a assets/www/ del APK (sin sw.js, design/, docs/, robot/, tests/).
// Solo lo que la página carga de verdad; una tarea con entradas y salida declaradas, enganchada a los assets de cada variante.
abstract class CopyWebAssets : DefaultTask() {
    @get:Internal abstract val webRoot: DirectoryProperty
    @get:Input abstract val patterns: ListProperty<String>
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) abstract val sources: ConfigurableFileCollection
    @get:OutputDirectory abstract val out: DirectoryProperty
    @get:Inject abstract val fs: FileSystemOperations

    @TaskAction
    fun copy() {
        val wanted = patterns.get()
        fs.sync {
            from(webRoot) {
                include(wanted)
                exclude("**/.*")
            }
            into(out.dir("www"))
        }
    }
}

val webIncludes = listOf("index.html", "fuentes.json", "css/**", "js/**", "vendor/**", "icons/**")
val webRootDir = rootProject.projectDir.parentFile
val copyWebAssets = tasks.register<CopyWebAssets>("copyWebAssets") {
    webRoot.set(webRootDir)
    patterns.set(webIncludes)
    sources.from(fileTree(webRootDir) {
        include(webIncludes)
        exclude("**/.*")
    })
    out.set(layout.buildDirectory.dir("generated/webAssets"))
}

// Versión: la inyecta CI (ORBITA_VERSION); en local, un valor por defecto.
val orbitaVersion = System.getenv("ORBITA_VERSION")?.takeIf { it.isNotBlank() } ?: "0.1.0"
val orbitaVersionCode = System.getenv("ORBITA_VERSION_CODE")?.toIntOrNull() ?: 1

// Firma release: solo si CI aporta el keystore (PKCS#12). Nunca se imprime nada.
val keystorePath = System.getenv("ORBITA_KEYSTORE_PATH")
val signingReady = !keystorePath.isNullOrBlank() && file(keystorePath).exists() &&
    !System.getenv("ORBITA_KEYSTORE_PASSWORD").isNullOrEmpty() &&
    !System.getenv("ORBITA_KEY_ALIAS").isNullOrEmpty() &&
    !System.getenv("ORBITA_KEY_PASSWORD").isNullOrEmpty()

android {
    namespace = "io.github.mrd0nut.orbita"
    compileSdk = 35

    defaultConfig {
        applicationId = "io.github.mrd0nut.orbita"
        minSdk = 24
        targetSdk = 35
        versionCode = orbitaVersionCode
        versionName = orbitaVersion
    }

    // BuildConfig.DEBUG: en release los logs no llevan detalle (mensajes de libbox, hosts, IPs); ver vpn/Logs.kt.
    // (El gancho de adb no lo usa: va en el source set src/debug y en release no existe.)
    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        if (signingReady) {
            create("orbita") {
                storeFile = file(keystorePath!!)
                storeType = "pkcs12"
                storePassword = System.getenv("ORBITA_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ORBITA_KEY_ALIAS")
                keyPassword = System.getenv("ORBITA_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (signingReady) signingConfig = signingConfigs.getByName("orbita")
        }
    }

    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "x86_64")
            isUniversalApk = false
        }
    }

    packaging {
        jniLibs {
            // Como SFA: .so extraídos, sin problemas de alineación de páginas.
            useLegacyPackaging = true
        }
    }

    testOptions {
        unitTests.all { test ->
            test.testLogging {
                events("passed", "failed", "skipped")
                exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
            }
        }
    }

    // Los tests JVM leen las mismas fixtures sintéticas que los tests de la web (tests/fixtures/links.txt).
    sourceSets.getByName("test").resources.srcDir(rootProject.file("../tests/fixtures"))

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

androidComponents {
    onVariants { variant ->
        variant.sources.assets?.addGeneratedSourceDirectory(copyWebAssets, CopyWebAssets::out)
    }
}

dependencies {
    // El AAR no se commitea: lo deja CI en app/libs/libbox.aar (job libbox).
    implementation(files("libs/libbox.aar"))
    implementation("androidx.core:core-ktx:1.13.1")
    // WebViewAssetLoader y el puente seguro (addWebMessageListener).
    implementation("androidx.webkit:webkit:1.14.0")
    // StateFlow del estado de la VPN y el resolvedor local (como SFA).
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.8.1")

    testImplementation("junit:junit:4.13.2")
    // android.jar solo trae stubs de org.json: en la JVM de los tests hace falta la implementación real.
    testImplementation("org.json:json:20240303")
}
