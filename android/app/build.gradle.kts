import java.util.Properties

plugins {
    id("com.android.application")
}

// 로컬 gradle.properties나 환경 변수로 기본 배포판이 바뀌지 않게 -P만 읽는다.
val chartdeskMarket = gradle.startParameter.projectProperties["chartdeskMarket"] == "true"
if (chartdeskMarket) {
    layout.buildDirectory.set(rootProject.layout.buildDirectory.dir("market"))
}

abstract class PrepareMarketAssets : DefaultTask() {
    @get:InputDirectory
    @get:PathSensitive(PathSensitivity.RELATIVE)
    abstract val publicDir: DirectoryProperty

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @get:Inject
    abstract val files: FileSystemOperations

    @TaskAction
    fun prepare() {
        val html = publicDir.file("index.html").get().asFile.readText()
            .replace(Regex("""(?i)<script\b[^>]*\bsrc\s*=\s*["']personal/[^"']+["'][^>]*>\s*</script>"""), "")
            .replace(Regex("""(?i)<button\b[^>]*\bid\s*=\s*["']signals-btn["'][^>]*>[^<]*</button>"""), "")
        check(!html.contains("personal/", true) && !html.contains("signals-btn", true)) {
            "판매판 index.html에 개인 기능 참조가 남았습니다."
        }
        files.sync {
            from(publicDir)
            exclude("personal/**", "index.html")
            into(outputDir)
        }
        outputDir.file("index.html").get().asFile.writeText(html)
    }
}

if (chartdeskMarket) {
    androidComponents.onVariants { variant ->
        val marketAssets = tasks.register<PrepareMarketAssets>("prepare${variant.name.replaceFirstChar { it.uppercase() }}MarketAssets") {
            publicDir.set(rootProject.layout.projectDirectory.dir("../public"))
        }
        requireNotNull(variant.sources.assets).addGeneratedSourceDirectory(marketAssets, PrepareMarketAssets::outputDir)
    }
}

// 버전은 데스크톱 앱과 같이 package.json 하나에서 정한다. 1.2.3 → versionCode 10203.
val appVersion: String = Regex("\"version\"\\s*:\\s*\"([^\"]+)\"")
    .find(rootProject.file("../package.json").readText())!!.groupValues[1]
val appVersionCode: Int = appVersion.split(".").map { it.toInt() }.let { (major, minor, patch) -> major * 10000 + minor * 100 + patch }

// 서명 키는 저장소 밖(사용자 폴더의 .chartdesk)에 둔다. android-signing.properties에 키 파일 이름과 비밀번호가 있다.
// 업데이트는 같은 키로 서명한 APK만 설치되므로 키를 잃어버리면 앱을 지우고 다시 깔아야 한다. 이 폴더는 따로 백업한다.
val signingDir = File(System.getProperty("user.home"), ".chartdesk")
val signing = Properties().apply {
    val file = File(signingDir, "android-signing.properties")
    if (!chartdeskMarket && file.exists()) file.inputStream().use { load(it) }
}

android {
    namespace = "com.sunya0804.chartdesk"
    compileSdk = 36

    defaultConfig {
        applicationId = if (chartdeskMarket) "com.sunya0804.chartdesk.market" else "com.sunya0804.chartdesk"
        manifestPlaceholders["chartdeskLabel"] = if (chartdeskMarket) "ChartDesk Market" else "ChartDesk"
        buildConfigField("boolean", "MARKET", chartdeskMarket.toString())
        minSdk = 26
        targetSdk = 36
        versionCode = appVersionCode
        versionName = appVersion
    }

    signingConfigs {
        if (signing.isNotEmpty()) {
            create("release") {
                storeFile = File(signingDir, signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    // 판매판에는 위에서 생성한 자산과 Android 전용 브리지만 넣는다.
    if (!chartdeskMarket) sourceSets {
        getByName("main") {
            assets.directories.add("../../public")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
