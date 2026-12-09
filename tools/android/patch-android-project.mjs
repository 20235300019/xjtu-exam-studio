import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ANDROID_MAIN_REL = 'src-tauri/gen/android/app/src/main';
const BRIDGE_MARKER_START = '// >>> XJTU_ANDROID_UPDATER_BRIDGE_START';
const BRIDGE_MARKER_END = '// <<< XJTU_ANDROID_UPDATER_BRIDGE_END';

/**
 * 递归查找目录下所有 MainActivity.kt
 */
function findMainActivityFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findMainActivityFiles(full));
    } else if (entry.isFile() && entry.name === 'MainActivity.kt') {
      results.push(full);
    }
  }
  return results;
}

/**
 * 确保 AndroidManifest.xml 包含所需权限与 FileProvider，并返回解析到的 authority 表达式
 */
export function patchAndroidManifest(androidMainDir) {
  const manifestPath = path.join(androidMainDir, 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
  }

  let manifest = fs.readFileSync(manifestPath, 'utf8');

  // 1. 确保 INTERNET 权限存在
  if (!manifest.includes('android.permission.INTERNET')) {
    manifest = manifest.replace(
      /<application\b/,
      '<uses-permission android:name="android.permission.INTERNET" />\n    <application',
    );
  }

  // 2. 确保 REQUEST_INSTALL_PACKAGES 权限存在（应用内拉起安装器必需）
  if (!manifest.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
    manifest = manifest.replace(
      /<application\b/,
      '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application',
    );
  }

  // 3. 检查是否已存在 androidx.core.content.FileProvider
  const providerRegex =
    /<provider\b[^>]*android:name\s*=\s*["']androidx\.core\.content\.FileProvider["'][\s\S]*?<\/provider>/;
  const existingProviderMatch = manifest.match(providerRegex);

  let authority = '${applicationId}.fileprovider';
  let pathsXmlRel = 'res/xml/apk_update_paths.xml';

  if (existingProviderMatch) {
    const providerBlock = existingProviderMatch[0];
    const authMatch = providerBlock.match(/android:authorities\s*=\s*["']([^"']+)["']/);
    if (authMatch?.[1]) {
      authority = authMatch[1];
    }
    const resMatch = providerBlock.match(/android:resource\s*=\s*["']@xml\/([^"']+)["']/);
    if (resMatch?.[1]) {
      pathsXmlRel = `res/xml/${resMatch[1]}.xml`;
    } else {
      // 已有 FileProvider 但未找到 @xml/... 时，补充 meta-data
      const updatedBlock = providerBlock.replace(
        /<\/provider>/,
        '    <meta-data\n                android:name="android.support.FILE_PROVIDER_PATHS"\n                android:resource="@xml/apk_update_paths" />\n        </provider>',
      );
      manifest = manifest.replace(providerBlock, updatedBlock);
    }
  } else {
    const providerSnippet = `        <provider
            android:name="androidx.core.content.FileProvider"
            android:authorities="\${applicationId}.fileprovider"
            android:exported="false"
            android:grantUriPermissions="true">
            <meta-data
                android:name="android.support.FILE_PROVIDER_PATHS"
                android:resource="@xml/apk_update_paths" />
        </provider>`;

    if (manifest.includes('</application>')) {
      manifest = manifest.replace('</application>', `${providerSnippet}\n    </application>`);
    } else {
      throw new Error('Invalid AndroidManifest.xml: missing </application>');
    }
  }

  fs.writeFileSync(manifestPath, manifest, 'utf8');

  // 4. 确保 FileProvider 对应的 paths xml 包含 <cache-path name="apk_updates" path="updates/" />
  const pathsXmlPath = path.join(androidMainDir, pathsXmlRel);
  fs.mkdirSync(path.dirname(pathsXmlPath), { recursive: true });
  const cachePathEntry = '    <cache-path name="apk_updates" path="updates/" />';

  if (fs.existsSync(pathsXmlPath)) {
    let pathsXml = fs.readFileSync(pathsXmlPath, 'utf8');
    if (!pathsXml.includes('path="updates/"') && !pathsXml.includes("path='updates/'")) {
      if (pathsXml.includes('</paths>')) {
        pathsXml = pathsXml.replace('</paths>', `${cachePathEntry}\n</paths>`);
      } else {
        pathsXml = `<?xml version="1.0" encoding="utf-8"?>\n<paths xmlns:android="http://schemas.android.com/apk/res/android">\n${cachePathEntry}\n</paths>\n`;
      }
      fs.writeFileSync(pathsXmlPath, pathsXml, 'utf8');
    }
  } else {
    const pathsXml = `<?xml version="1.0" encoding="utf-8"?>\n<paths xmlns:android="http://schemas.android.com/apk/res/android">\n${cachePathEntry}\n</paths>\n`;
    fs.writeFileSync(pathsXmlPath, pathsXml, 'utf8');
  }

  return { manifestPath, pathsXmlPath, authority };
}

/**
 * 覆盖 res/values/strings.xml 中的 app_name 与 main_activity_title，确保桌面与任务切换器显示中文品牌名
 */
export function patchAndroidStringsXml(androidMainDir, appName = '西域刷题') {
  const stringsPath = path.join(androidMainDir, 'res/values/strings.xml');
  const escaped = appName
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  if (!fs.existsSync(stringsPath)) {
    fs.mkdirSync(path.dirname(stringsPath), { recursive: true });
    const content = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <string name="app_name">${escaped}</string>
    <string name="main_activity_title">${escaped}</string>
</resources>
`;
    fs.writeFileSync(stringsPath, content, 'utf8');
    return { stringsPath, updated: true };
  }

  let xml = fs.readFileSync(stringsPath, 'utf8');
  const original = xml;

  for (const key of ['app_name', 'main_activity_title']) {
    const tagRegex = new RegExp(`(<string\\s+name=["']${key}["'][^>]*>)[\\s\\S]*?(<\\/string>)`);
    if (tagRegex.test(xml)) {
      xml = xml.replace(tagRegex, `$1${escaped}$2`);
    } else if (xml.includes('</resources>')) {
      xml = xml.replace('</resources>', `    <string name="${key}">${escaped}</string>\n</resources>`);
    }
  }

  if (xml !== original) {
    fs.writeFileSync(stringsPath, xml, 'utf8');
  }
  return { stringsPath, updated: xml !== original };
}

/**
 * 关闭 themes.xml 中的半透明状态栏，防止状态栏穿透
 */
export function patchThemesXml(androidMainDir) {
  const themesPath = path.join(androidMainDir, 'res/values/themes.xml');
  if (!fs.existsSync(themesPath)) return false;
  const original = fs.readFileSync(themesPath, 'utf8');
  const updated = original.replace(
    /<item\s+name="android:windowTranslucentStatus">true<\/item>/g,
    '<item name="android:windowTranslucentStatus">false</item>',
  );
  if (updated !== original) {
    fs.writeFileSync(themesPath, updated, 'utf8');
  }
  return true;
}

/**
 * 将 manifest 中的 ${applicationId} 占位符转换为 Kotlin 运行时表达式
 */
function authorityToKotlinExpr(authority) {
  if (authority.includes('${applicationId}')) {
    const escaped = authority.replace(/\$\{applicationId\}/g, '$packageName');
    return `"${escaped}"`;
  }
  return `"${authority}"`;
}

function buildBridgeClassKotlin(authority) {
  const authorityExpr = authorityToKotlinExpr(authority);
  return `${BRIDGE_MARKER_START}
private class AndroidUpdaterBridge(
    private val activity: Activity,
    private val webView: WebView,
) {
    private val activeToken = AtomicLong(0L)
    private val cancelled = AtomicBoolean(false)

    @JavascriptInterface
    fun isSupported(): Boolean = true

    @JavascriptInterface
    fun cancelDownload() {
        cancelled.set(true)
        activeToken.incrementAndGet()
    }

    @JavascriptInterface
    fun installCachedApk(fileName: String): Boolean {
        val safeName = sanitizeApkFileName(fileName)
        val updatesDir = File(activity.cacheDir, "updates")
        val apkFile = File(updatesDir, safeName)
        if (!apkFile.exists() || apkFile.length() <= 0L) {
            return false
        }
        return triggerInstall(apkFile, safeName, apkFile.length(), apkFile.length())
    }

    @JavascriptInterface
    fun downloadAndInstall(url: String, fileName: String) {
        val safeName = sanitizeApkFileName(fileName)
        val token = activeToken.incrementAndGet()
        cancelled.set(false)

        Thread {
            val updatesDir = File(activity.cacheDir, "updates")
            if (!updatesDir.exists()) {
                updatesDir.mkdirs()
            }
            val targetFile = File(updatesDir, safeName)
            val partFile = File(updatesDir, "$safeName.part")

            try {
                emitState(
                    stage = "downloading",
                    percent = 0,
                    downloadedBytes = 0L,
                    totalBytes = -1L,
                    fileName = safeName,
                )

                val conn = openConnectionFollowingRedirects(url)
                val status = conn.responseCode
                if (status !in 200..299) {
                    conn.disconnect()
                    throw IllegalStateException("HTTP $status")
                }

                val totalBytes = conn.contentLengthLong
                var downloadedBytes = 0L
                var lastEmitAt = 0L

                conn.inputStream.use { input ->
                    FileOutputStream(partFile).use { output ->
                        val buffer = ByteArray(16 * 1024)
                        while (true) {
                            if (cancelled.get() || activeToken.get() != token) {
                                partFile.delete()
                                emitState(
                                    stage = "cancelled",
                                    percent = 0,
                                    downloadedBytes = downloadedBytes,
                                    totalBytes = totalBytes,
                                    fileName = safeName,
                                )
                                return@Thread
                            }
                            val read = input.read(buffer)
                            if (read == -1) break
                            output.write(buffer, 0, read)
                            downloadedBytes += read

                            val now = SystemClock.elapsedRealtime()
                            if (now - lastEmitAt >= 150L) {
                                lastEmitAt = now
                                val percent = if (totalBytes > 0L) {
                                    ((downloadedBytes * 100L) / totalBytes).toInt().coerceIn(0, 100)
                                } else {
                                    0
                                }
                                emitState(
                                    stage = "downloading",
                                    percent = percent,
                                    downloadedBytes = downloadedBytes,
                                    totalBytes = totalBytes,
                                    fileName = safeName,
                                )
                            }
                        }
                        output.flush()
                    }
                }
                conn.disconnect()

                if (cancelled.get() || activeToken.get() != token) {
                    partFile.delete()
                    emitState(
                        stage = "cancelled",
                        percent = 0,
                        downloadedBytes = downloadedBytes,
                        totalBytes = totalBytes,
                        fileName = safeName,
                    )
                    return@Thread
                }

                if (!partFile.exists() || partFile.length() <= 0L) {
                    throw IllegalStateException("下载文件为空")
                }

                if (targetFile.exists()) {
                    targetFile.delete()
                }
                if (!partFile.renameTo(targetFile)) {
                    partFile.copyTo(targetFile, overwrite = true)
                    partFile.delete()
                }

                val finalSize = targetFile.length()
                val effectiveTotal = if (totalBytes > 0L) totalBytes else finalSize
                emitState(
                    stage = "downloading",
                    percent = 100,
                    downloadedBytes = finalSize,
                    totalBytes = effectiveTotal,
                    fileName = safeName,
                )

                triggerInstall(targetFile, safeName, finalSize, effectiveTotal)
            } catch (t: Throwable) {
                partFile.delete()
                emitState(
                    stage = "error",
                    percent = 0,
                    downloadedBytes = 0L,
                    totalBytes = -1L,
                    fileName = safeName,
                    error = t.message ?: t.javaClass.simpleName,
                )
            }
        }.start()
    }

    private fun openConnectionFollowingRedirects(rawUrl: String): HttpURLConnection {
        var currentUrl = rawUrl.trim()
        var redirects = 0
        while (redirects <= 8) {
            val conn = (URL(currentUrl).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 30_000
                readTimeout = 30_000
                requestMethod = "GET"
                setRequestProperty(
                    "User-Agent",
                    "XJTU-Exam-Studio-Android-Updater/1.0 (Android \${Build.VERSION.RELEASE})",
                )
            }
            val code = conn.responseCode
            if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                code == HttpURLConnection.HTTP_MOVED_TEMP ||
                code == HttpURLConnection.HTTP_SEE_OTHER ||
                code == 307 ||
                code == 308
            ) {
                val location = conn.getHeaderField("Location")
                conn.disconnect()
                if (location.isNullOrBlank()) {
                    throw IllegalStateException("重定向缺少 Location 头 (HTTP $code)")
                }
                currentUrl = URL(URL(currentUrl), location).toString()
                redirects += 1
                continue
            }
            return conn
        }
        throw IllegalStateException("重定向次数过多")
    }

    private fun triggerInstall(
        apkFile: File,
        safeName: String,
        downloadedBytes: Long,
        totalBytes: Long,
    ): Boolean {
        val packageName = activity.packageName
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            !activity.packageManager.canRequestPackageInstalls()
        ) {
            emitState(
                stage = "need_install_permission",
                percent = 100,
                downloadedBytes = downloadedBytes,
                totalBytes = totalBytes,
                fileName = safeName,
            )
            activity.runOnUiThread {
                try {
                    val settingsIntent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName"),
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    activity.startActivity(settingsIntent)
                } catch (_: Throwable) {
                    // 部分定制 ROM 可能不支持直达未知来源设置页，保持提示由用户手动开启
                }
            }
            return false
        }

        val authority = ${authorityExpr}
        val apkUri = FileProvider.getUriForFile(activity, authority, apkFile)
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.runOnUiThread {
            try {
                activity.startActivity(installIntent)
                emitState(
                    stage = "installing",
                    percent = 100,
                    downloadedBytes = downloadedBytes,
                    totalBytes = totalBytes,
                    fileName = safeName,
                )
            } catch (t: Throwable) {
                emitState(
                    stage = "error",
                    percent = 100,
                    downloadedBytes = downloadedBytes,
                    totalBytes = totalBytes,
                    fileName = safeName,
                    error = t.message ?: "无法拉起系统安装器",
                )
            }
        }
        return true
    }

    private fun sanitizeApkFileName(raw: String): String {
        val cleaned = raw.trim().replace(Regex("[^a-zA-Z0-9._-]"), "_")
        val base = if (cleaned.isBlank()) "xjtu-exam-studio-update.apk" else cleaned
        return if (base.endsWith(".apk", ignoreCase = true)) base else "$base.apk"
    }

    private fun emitState(
        stage: String,
        percent: Int,
        downloadedBytes: Long,
        totalBytes: Long,
        fileName: String,
        error: String? = null,
    ) {
        val payload = JSONObject().apply {
            put("stage", stage)
            put("percent", percent)
            put("downloadedBytes", downloadedBytes)
            put("totalBytes", totalBytes)
            put("fileName", fileName)
            if (!error.isNullOrBlank()) {
                put("error", error)
            }
        }.toString()
        val js = "window.__XJTU_ANDROID_UPDATER_EVENT__&&window.__XJTU_ANDROID_UPDATER_EVENT__($payload);"
        webView.post {
            webView.evaluateJavascript(js, null)
        }
    }
}
${BRIDGE_MARKER_END}`;
}

/**
 * 幂等修补 MainActivity.kt：关闭 edge-to-edge 穿透并注入 AndroidUpdaterBridge
 */
export function patchMainActivity(ktPath, authority) {
  let src = fs.readFileSync(ktPath, 'utf8');

  // 1. 移除旧版桥接代码块（保证幂等替换）
  const bridgeBlockRegex = new RegExp(
    `\\n?${BRIDGE_MARKER_START}[\\s\\S]*?${BRIDGE_MARKER_END}\\s*`,
    'g',
  );
  src = src.replace(bridgeBlockRegex, '\n');

  // 2. 移除可能导致状态栏穿透的 enableEdgeToEdge 调用
  src = src.replace(/^[ \t]*enableEdgeToEdge\s*\([^)]*\)\s*\r?\n/gm, '');
  src = src.replace(/^[ \t]*import\s+androidx\.activity\.enableEdgeToEdge\s*\r?\n/gm, '');

  // 3. 确保所有必需导入完整存在
  const requiredImports = [
    'import android.app.Activity',
    'import android.content.Intent',
    'import android.net.Uri',
    'import android.os.Build',
    'import android.os.Bundle',
    'import android.os.SystemClock',
    'import android.provider.Settings',
    'import android.webkit.JavascriptInterface',
    'import android.webkit.WebView',
    'import androidx.core.content.FileProvider',
    'import androidx.core.view.WindowCompat',
    'import org.json.JSONObject',
    'import java.io.File',
    'import java.io.FileOutputStream',
    'import java.net.HttpURLConnection',
    'import java.net.URL',
    'import java.util.concurrent.atomic.AtomicBoolean',
    'import java.util.concurrent.atomic.AtomicLong',
  ];

  const missingImports = requiredImports.filter((imp) => !src.includes(imp));
  if (missingImports.length > 0) {
    src = src.replace(
      /(^package\s+[^\r\n]+\r?\n)/m,
      `$1\n${missingImports.join('\n')}\n`,
    );
  }

  // 4. 确保 onCreate 中关闭状态栏穿透
  if (!src.includes('setDecorFitsSystemWindows')) {
    if (src.includes('override fun onCreate(')) {
      src = src.replace(
        /(super\.onCreate\([^\r\n]*\))/,
        '$1\n        WindowCompat.setDecorFitsSystemWindows(window, true)',
      );
    } else if (/class\s+MainActivity\s*:\s*TauriActivity\s*\(\)\s*\{/.test(src)) {
      src = src.replace(
        /(class\s+MainActivity\s*:\s*TauriActivity\s*\(\)\s*\{)/,
        `$1\n    override fun onCreate(savedInstanceState: Bundle?) {\n        super.onCreate(savedInstanceState)\n        WindowCompat.setDecorFitsSystemWindows(window, true)\n    }\n`,
      );
    } else {
      src = src.replace(
        /(class\s+MainActivity\s*:\s*TauriActivity\s*\(\))/,
        `$1 {\n    override fun onCreate(savedInstanceState: Bundle?) {\n        super.onCreate(savedInstanceState)\n        WindowCompat.setDecorFitsSystemWindows(window, true)\n    }\n}`,
      );
    }
  }

  // 5. 确保 onWebViewCreate 中注册 __XJTU_ANDROID_UPDATER__
  const registerCall =
    'webView.addJavascriptInterface(AndroidUpdaterBridge(this, webView), "__XJTU_ANDROID_UPDATER__")';
  if (!src.includes('__XJTU_ANDROID_UPDATER__')) {
    if (/override\s+fun\s+onWebViewCreate\s*\(\s*webView\s*:\s*WebView\s*\)\s*\{/.test(src)) {
      if (src.includes('super.onWebViewCreate(webView)')) {
        src = src.replace(
          /(super\.onWebViewCreate\s*\(\s*webView\s*\))/,
          `$1\n        ${registerCall}`,
        );
      } else {
        src = src.replace(
          /(override\s+fun\s+onWebViewCreate\s*\(\s*webView\s*:\s*WebView\s*\)\s*\{)/,
          `$1\n        super.onWebViewCreate(webView)\n        ${registerCall}`,
        );
      }
    } else {
      const onWebViewCreateMethod = `
    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        ${registerCall}
    }
`;
      const lastBraceIdx = src.lastIndexOf('}');
      if (lastBraceIdx === -1) {
        throw new Error(`Invalid MainActivity.kt without closing brace: ${ktPath}`);
      }
      src = `${src.slice(0, lastBraceIdx)}${onWebViewCreateMethod}${src.slice(lastBraceIdx)}`;
    }
  }

  // 6. 附加 AndroidUpdaterBridge 类到文件末尾
  src = `${src.trimEnd()}\n\n${buildBridgeClassKotlin(authority)}\n`;

  fs.writeFileSync(ktPath, src, 'utf8');
  return ktPath;
}

/**
 * 对 Tauri 生成的 Android 工程执行幂等加固与原生更新桥接注入
 */
export function patchAndroidProject(androidMainDir = path.resolve(process.cwd(), DEFAULT_ANDROID_MAIN_REL)) {
  if (!fs.existsSync(androidMainDir)) {
    throw new Error(`Android main directory not found: ${androidMainDir}`);
  }

  const { manifestPath, pathsXmlPath, authority } = patchAndroidManifest(androidMainDir);
  const { stringsPath, updated: stringsPatched } = patchAndroidStringsXml(androidMainDir);
  const themesPatched = patchThemesXml(androidMainDir);
  const ktFiles = findMainActivityFiles(path.join(androidMainDir, 'java'));
  if (ktFiles.length === 0) {
    throw new Error(`MainActivity.kt not found under ${path.join(androidMainDir, 'java')}`);
  }

  for (const kt of ktFiles) {
    patchMainActivity(kt, authority);
  }

  return {
    androidMainDir,
    manifestPath,
    pathsXmlPath,
    stringsPath,
    stringsPatched,
    authority,
    themesPatched,
    patchedMainActivities: ktFiles,
  };
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCliEntry) {
  const customDir = process.argv[2] ? path.resolve(process.argv[2]) : undefined;
  const result = patchAndroidProject(customDir);
  console.log('[patch-android-project] Patched successfully:', JSON.stringify(result, null, 2));
}
