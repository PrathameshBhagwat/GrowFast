using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Management;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("GrowFast Printer Setup")]
[assembly: System.Reflection.AssemblyProduct("GrowFast Printer Setup")]
[assembly: System.Reflection.AssemblyCompany("GrowFast")]
[assembly: System.Reflection.AssemblyVersion("2.1.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("2.1.0.0")]

internal sealed class SetupForm : Form {
    private const string AppVersion = "2.1.0";
    private const string UninstallKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\GrowFastPrintBridge";
    private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RunValueName = "GrowFastPrintingService";
    private const string PayloadResourceName = "GrowFast.payload.zip";

    private static readonly string[] ExpectedPayloadFiles = new[] {
        "node.exe",
        "NODE_LICENSE.txt",
        "runtime.sha256",
        "GrowFastPrintingService.exe",
        "server.mjs",
        "driver-pages.mjs",
        "windows-driver.ps1",
        "version.json",
    };

    private readonly Color ink = Color.FromArgb(18, 43, 61);
    private readonly Color teal = Color.FromArgb(0, 110, 93);
    private readonly Color amber = Color.FromArgb(180, 98, 12);
    private readonly Color red = Color.FromArgb(162, 48, 44);

    private readonly Label titleLabel;
    private readonly Label statusLabel;
    private readonly TextBox detailsBox;
    private readonly ProgressBar progress;
    private readonly Button actionBtn;
    private readonly Button cancelBtn;

    private readonly string targetDir;
    private readonly string sandboxDir;
    private readonly bool isUninstall;
    private bool finished;
    private bool installing;

    [STAThread]
    private static int Main(string[] args) {
        bool verifyPayload = HasFlag(args, "--verify-payload");
        bool silent = HasFlag(args, "--silent");
        bool uninstall = HasFlag(args, "--uninstall");
        string sandbox = GetArgValue(args, "--sandbox");

        if (verifyPayload) {
            return RunVerifyPayload();
        }

        string installDir = !string.IsNullOrEmpty(sandbox)
            ? Path.GetFullPath(sandbox)
            : Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                "GrowFast",
                "PrintBridge"
            );

        if (silent) {
            try {
                if (uninstall) {
                    RunUninstallCore(installDir, !string.IsNullOrEmpty(sandbox));
                    Console.WriteLine("UNINSTALL_OK " + AppVersion);
                } else {
                    string summary = RunInstallCore(installDir, !string.IsNullOrEmpty(sandbox), null);
                    Console.WriteLine("INSTALL_OK " + AppVersion + " | " + summary);
                }
                return 0;
            } catch (Exception ex) {
                Console.Error.WriteLine("SETUP_ERROR: " + ex.Message);
                return 1;
            }
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var form = new SetupForm(installDir, sandbox, uninstall)) {
            Application.Run(form);
        }
        return 0;
    }

    private static bool HasFlag(string[] args, string flag) {
        foreach (string a in args) {
            if (string.Equals(a, flag, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    private static string GetArgValue(string[] args, string name) {
        for (int i = 0; i < args.Length - 1; i++) {
            if (string.Equals(args[i], name, StringComparison.OrdinalIgnoreCase)) {
                return args[i + 1];
            }
        }
        return null;
    }

    private SetupForm(string installDir, string sandbox, bool uninstall) {
        targetDir = installDir;
        sandboxDir = sandbox;
        isUninstall = uninstall;

        bool existing = File.Exists(Path.Combine(targetDir, "GrowFastPrintingService.exe"));
        Text = "GrowFast Printer Setup  v" + AppVersion;
        Font = new Font("Segoe UI", 9.5f);
        ForeColor = ink;
        BackColor = Color.White;
        ClientSize = new Size(540, 390);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        StartPosition = FormStartPosition.CenterScreen;
        MaximizeBox = false;

        var header = new Panel { Bounds = new Rectangle(0, 0, 540, 68), BackColor = teal };
        Controls.Add(header);
        header.Controls.Add(new Label {
            Bounds = new Rectangle(24, 12, 490, 26),
            Text = "GROWFAST PRINTER SETUP",
            ForeColor = Color.White,
            Font = new Font("Segoe UI", 13f, FontStyle.Bold),
            BackColor = Color.Transparent,
        });
        header.Controls.Add(new Label {
            Bounds = new Rectangle(24, 40, 490, 20),
            Text = "Release Version " + AppVersion + "  ·  TSC TE244 Windows Printing Service (Unsigned)",
            ForeColor = Color.FromArgb(215, 240, 236),
            Font = new Font("Segoe UI", 8.5f),
            BackColor = Color.Transparent,
        });

        titleLabel = new Label {
            Bounds = new Rectangle(24, 84, 492, 26),
            Font = new Font("Segoe UI", 11.5f, FontStyle.Bold),
            Text = isUninstall
                ? "Uninstall GrowFast Print Bridge?"
                : (existing ? "Upgrade or Repair GrowFast Print Bridge v" + AppVersion : "Install GrowFast Print Bridge v" + AppVersion),
        };
        Controls.Add(titleLabel);

        statusLabel = new Label {
            Bounds = new Rectangle(24, 114, 492, 22),
            Font = new Font("Segoe UI", 9f),
            Text = isUninstall
                ? "Stops the background GrowFast service and removes startup entries cleanly."
                : "Automatic Windows sign-in startup, tray controls, and USB TE244 detection.",
        };
        Controls.Add(statusLabel);

        detailsBox = new TextBox {
            Bounds = new Rectangle(24, 146, 492, 136),
            Multiline = true,
            ReadOnly = true,
            ScrollBars = ScrollBars.Vertical,
            BackColor = Color.FromArgb(245, 248, 248),
            ForeColor = ink,
            BorderStyle = BorderStyle.FixedSingle,
            Text = isUninstall
                ? "Install folder:\r\n" + targetDir + "\r\n\r\nClick Uninstall to remove GrowFast Print Bridge."
                : "Install folder (current Windows user):\r\n" + targetDir + "\r\n\r\nIncludes:\r\n• Bundled Node.js runtime & Windows driver spooler (zero external downloads)\r\n• System Tray status & automatic USB TE244 detection (USB001–USB005+)\r\n• Automatic background startup when you sign in to Windows\r\n\r\nNo test labels will be printed during setup.",
        };
        Controls.Add(detailsBox);

        progress = new ProgressBar {
            Bounds = new Rectangle(24, 294, 492, 16),
            Style = ProgressBarStyle.Continuous,
            Minimum = 0,
            Maximum = 100,
            Value = 0,
        };
        Controls.Add(progress);

        actionBtn = new Button {
            Bounds = new Rectangle(260, 326, 136, 40),
            Text = isUninstall ? "Uninstall" : (existing ? "Upgrade / Repair" : "Install"),
            FlatStyle = FlatStyle.Flat,
            BackColor = teal,
            ForeColor = Color.White,
            Cursor = Cursors.Hand,
        };
        actionBtn.FlatAppearance.BorderSize = 0;
        actionBtn.Click += async (s, e) => await OnActionClickedAsync();
        Controls.Add(actionBtn);

        cancelBtn = new Button {
            Bounds = new Rectangle(406, 326, 110, 40),
            Text = "Close",
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.FromArgb(244, 246, 248),
            ForeColor = ink,
            Cursor = Cursors.Hand,
        };
        cancelBtn.Click += (s, e) => Close();
        Controls.Add(cancelBtn);

        FormClosing += (s, e) => {
            if (installing) e.Cancel = true;
        };
    }

    private void AppendLog(string line) {
        if (IsDisposed) return;
        Action apply = () => {
            detailsBox.AppendText((detailsBox.TextLength > 0 ? "\r\n" : "") + line);
        };
        if (InvokeRequired) BeginInvoke(apply);
        else apply();
    }

    private async Task OnActionClickedAsync() {
        if (finished) {
            Close();
            return;
        }
        installing = true;
        actionBtn.Enabled = false;
        cancelBtn.Enabled = false;
        detailsBox.Clear();
        progress.Value = 15;

        try {
            if (isUninstall) {
                statusLabel.Text = "Removing GrowFast Print Bridge...";
                await Task.Run(() => RunUninstallCore(targetDir, !string.IsNullOrEmpty(sandboxDir)));
                progress.Value = 100;
                statusLabel.Text = "Uninstall Complete";
                statusLabel.ForeColor = teal;
                AppendLog("GrowFast Print Bridge has been removed cleanly.");
                finished = true;
                actionBtn.Text = "Finish";
                actionBtn.Enabled = true;
            } else {
                statusLabel.Text = "Installing and detecting compatible TSC TE244 printer...";
                string summary = await Task.Run(() => RunInstallCore(
                    targetDir,
                    !string.IsNullOrEmpty(sandboxDir),
                    line => {
                        AppendLog(line);
                    }
                ));
                progress.Value = 100;
                titleLabel.Text = "GrowFast Print Bridge v" + AppVersion + " Ready";
                statusLabel.Text = "Installation succeeded — active in System Tray.";
                statusLabel.ForeColor = teal;
                AppendLog("");
                AppendLog("READY: " + summary);
                finished = true;
                actionBtn.Text = "Finish";
                actionBtn.Enabled = true;
            }
        } catch (Exception ex) {
            progress.Value = 0;
            statusLabel.Text = "Action Stopped — Review Details Below";
            statusLabel.ForeColor = red;
            AppendLog("ERROR: " + ex.Message);
            actionBtn.Enabled = true;
            cancelBtn.Enabled = true;
        } finally {
            installing = false;
        }
    }

    private static int RunVerifyPayload() {
        try {
            using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(PayloadResourceName)) {
                if (stream == null) throw new Exception("Embedded payload resource missing.");
                using (var archive = new ZipArchive(stream, ZipArchiveMode.Read)) {
                    var entries = new Dictionary<string, ZipArchiveEntry>(StringComparer.OrdinalIgnoreCase);
                    foreach (var entry in archive.Entries) {
                        entries[entry.FullName] = entry;
                    }
                    foreach (string req in ExpectedPayloadFiles) {
                        if (!entries.ContainsKey(req)) throw new Exception("Missing payload entry: " + req);
                    }

                    string expectedHash;
                    using (var sr = new StreamReader(entries["runtime.sha256"].Open(), Encoding.UTF8)) {
                        expectedHash = sr.ReadToEnd().Split(new[] { ' ', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0].Trim();
                    }
                    string actualHash;
                    using (var sha = SHA256.Create())
                    using (var ns = entries["node.exe"].Open()) {
                        actualHash = BytesToHex(sha.ComputeHash(ns));
                    }
                    if (!string.Equals(actualHash, expectedHash, StringComparison.OrdinalIgnoreCase)) {
                        throw new Exception("Embedded node.exe SHA-256 mismatch.");
                    }

                    string versionText;
                    using (var vs = new StreamReader(entries["version.json"].Open(), Encoding.UTF8)) {
                        versionText = vs.ReadToEnd();
                    }
                    if (!versionText.Contains("\"" + AppVersion + "\"")) {
                        throw new Exception("Unexpected payload version.json content.");
                    }
                    Console.WriteLine("PAYLOAD_VERIFIED " + AppVersion + " " + actualHash);
                    return 0;
                }
            }
        } catch (Exception ex) {
            Console.Error.WriteLine("VERIFY_FAILED: " + ex.Message);
            return 1;
        }
    }

    private static string RunInstallCore(string installDir, bool sandboxMode, Action<string> log) {
        Action<string> emit = log ?? (s => {});
        if (!sandboxMode) {
            emit("Checking Windows printer queue...");
            EnsureNoPendingTscJobs();
        }

        string parentDir = Path.GetDirectoryName(installDir) ?? installDir;
        Directory.CreateDirectory(parentDir);

        string stageDir = installDir + ".stage";
        string backupDir = installDir + ".previous";
        if (Directory.Exists(stageDir)) Directory.Delete(stageDir, true);
        Directory.CreateDirectory(stageDir);

        emit("Extracting and verifying bundled runtime...");
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(PayloadResourceName)) {
            if (stream == null) throw new Exception("Embedded installer payload missing.");
            using (var archive = new ZipArchive(stream, ZipArchiveMode.Read)) {
                foreach (var entry in archive.Entries) {
                    if (string.IsNullOrEmpty(entry.Name)) continue;
                    string destPath = Path.GetFullPath(Path.Combine(stageDir, entry.FullName));
                    if (!destPath.StartsWith(Path.GetFullPath(stageDir) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) {
                        throw new Exception("Unsafe archive path: " + entry.FullName);
                    }
                    Directory.CreateDirectory(Path.GetDirectoryName(destPath));
                    using (var src = entry.Open())
                    using (var dst = File.Create(destPath)) {
                        src.CopyTo(dst);
                    }
                }
            }
        }

        foreach (string req in ExpectedPayloadFiles) {
            if (!File.Exists(Path.Combine(stageDir, req))) {
                throw new Exception("Extracted runtime missing required file: " + req);
            }
        }

        string expectedSha = File.ReadAllText(Path.Combine(stageDir, "runtime.sha256"), Encoding.UTF8)
            .Split(new[] { ' ', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0].Trim();
        string actualSha = ComputeFileSha256(Path.Combine(stageDir, "node.exe"));
        if (!string.Equals(actualSha, expectedSha, StringComparison.OrdinalIgnoreCase)) {
            throw new Exception("Node.js runtime SHA-256 verification failed.");
        }

        // Verify syntax of server.mjs using bundled node.exe
        VerifyServerSyntax(Path.Combine(stageDir, "node.exe"), Path.Combine(stageDir, "server.mjs"));
        emit("Runtime SHA-256 and server syntax verified.");

        if (!sandboxMode) {
            emit("Checking any active GrowFast bridge on 127.0.0.1:17440...");
            StopOwnedInstalledProcesses(installDir);
            WaitForPort17440OrFailSafely();
        }

        bool movedOld = false;
        bool movedNew = false;
        try {
            if (Directory.Exists(backupDir)) Directory.Delete(backupDir, true);
            if (Directory.Exists(installDir)) {
                Directory.Move(installDir, backupDir);
                movedOld = true;
            }
            Directory.Move(stageDir, installDir);
            movedNew = true;

            string selfExe = Assembly.GetExecutingAssembly().Location;
            if (!string.IsNullOrEmpty(selfExe) && File.Exists(selfExe) &&
                !string.Equals(Path.GetFullPath(selfExe), Path.GetFullPath(Path.Combine(installDir, "Uninstall.exe")), StringComparison.OrdinalIgnoreCase)) {
                File.Copy(selfExe, Path.Combine(installDir, "Uninstall.exe"), true);
            }

            if (sandboxMode) {
                File.WriteAllText(
                    Path.Combine(installDir, "sandbox-install.json"),
                    "{\"version\":\"" + AppVersion + "\",\"startup\":\"HKCU\\\\...\\\\Run\",\"uninstall\":\"Uninstall.exe --uninstall\"}\n",
                    new UTF8Encoding(false)
                );
                if (movedOld && Directory.Exists(backupDir)) Directory.Delete(backupDir, true);
                emit("Sandbox installation complete.");
                return "Sandbox install & payload verified (" + installDir + ")";
            }

            emit("Configuring per-user Windows sign-in startup and uninstaller...");
            RegisterUserInstallEntries(installDir);

            emit("Starting GrowFast Printing Service in System Tray...");
            StartTrayService(installDir);

            string summary = VerifyBridgeHealthAndPrinters();
            if (movedOld && Directory.Exists(backupDir)) {
                Directory.Delete(backupDir, true);
            }
            emit("Bridge health verified on 127.0.0.1:17440 (v" + AppVersion + ").");
            return summary;
        } catch {
            if (!sandboxMode) {
                StopOwnedInstalledProcesses(installDir);
            }
            try { if (movedNew && Directory.Exists(installDir)) Directory.Delete(installDir, true); } catch {}
            try { if (movedOld && Directory.Exists(backupDir)) Directory.Move(backupDir, installDir); } catch {}
            try { if (Directory.Exists(stageDir)) Directory.Delete(stageDir, true); } catch {}
            throw;
        }
    }

    private static void RunUninstallCore(string installDir, bool sandboxMode) {
        if (!sandboxMode) {
            EnsureNoPendingTscJobs();
            StopOwnedInstalledProcesses(installDir);
            RemoveUserInstallEntries();
        }

        if (!Directory.Exists(installDir)) return;

        string selfExe = Assembly.GetExecutingAssembly().Location;
        bool runningFromInstallDir = !string.IsNullOrEmpty(selfExe) &&
            Path.GetFullPath(selfExe).StartsWith(Path.GetFullPath(installDir) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);

        if (sandboxMode || !runningFromInstallDir) {
            Directory.Delete(installDir, true);
            return;
        }

        // Clean payload files immediately and schedule brief delayed folder cleanup after Uninstall.exe exits
        foreach (string file in Directory.GetFiles(installDir)) {
            if (string.Equals(Path.GetFullPath(file), Path.GetFullPath(selfExe), StringComparison.OrdinalIgnoreCase)) continue;
            try { File.Delete(file); } catch {}
        }
        var psi = new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 3 > nul & rmdir /s /q \"" + installDir + "\"") {
            CreateNoWindow = true,
            UseShellExecute = false,
            WindowStyle = ProcessWindowStyle.Hidden,
        };
        Process.Start(psi);
    }

    private static void EnsureNoPendingTscJobs() {
        try {
            using (var search = new ManagementObjectSearcher(@"root\StandardCimv2", "SELECT Name, DriverName, JobCount FROM MSFT_Printer"))
            using (var list = search.Get()) {
                foreach (ManagementObject q in list) {
                    string drv = Convert.ToString(q["DriverName"]) ?? "";
                    uint jobs = q["JobCount"] != null ? Convert.ToUInt32(q["JobCount"]) : 0;
                    if (Regex.IsMatch(drv, @"(?i)\bTE[- ]?244\b") && jobs > 0) {
                        throw new Exception("Pending print jobs detected on \"" + Convert.ToString(q["Name"]) + "\". Verify labels and clear the Windows queue before continuing.");
                    }
                }
            }
        } catch (ManagementException) {
            // Ignore WMI unavailable edge case; spooler check best-effort
        }
    }

    private static void StopOwnedInstalledProcesses(string installDir) {
        string normDir = Path.GetFullPath(installDir).TrimEnd('\\') + "\\";
        try {
            using (var searcher = new ManagementObjectSearcher("SELECT ProcessId, ExecutablePath FROM Win32_Process WHERE Name='GrowFastPrintingService.exe' OR Name='node.exe'"))
            using (var procs = searcher.Get()) {
                foreach (ManagementObject p in procs) {
                    string exePath = Convert.ToString(p["ExecutablePath"]) ?? "";
                    if (!exePath.StartsWith(normDir, StringComparison.OrdinalIgnoreCase)) continue;
                    int pid = Convert.ToInt32(p["ProcessId"]);
                    try {
                        using (var proc = Process.GetProcessById(pid)) {
                            proc.CloseMainWindow();
                            if (!proc.WaitForExit(2500)) {
                                proc.Kill();
                                proc.WaitForExit(2500);
                            }
                        }
                    } catch {
                        // Process already exited
                    }
                }
            }
        } catch {
            // Best-effort safe shutdown of previously installed files only
        }
    }

    private static void WaitForPort17440OrFailSafely() {
        for (int i = 0; i < 6; i++) {
            bool busy = false;
            foreach (var ep in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()) {
                if (ep.Port == 17440 && (ep.Address.Equals(IPAddress.Loopback) || ep.Address.Equals(IPAddress.Any))) {
                    busy = true;
                    break;
                }
            }
            if (!busy) return;
            Thread.Sleep(500);
        }

        // Check safely who owns 17440 without killing external processes
        string hint = "Close the existing process or older bridge on port 17440, then click Install again.";
        try {
            using (var http = new HttpClient { Timeout = TimeSpan.FromSeconds(2) }) {
                var json = http.GetStringAsync("http://127.0.0.1:17440/health").GetAwaiter().GetResult();
                if (json.Contains("growfast-tsc-print-bridge")) {
                    hint = "Another GrowFast Print Bridge window/version is currently running on port 17440. Close or uninstall the older bridge first (setup never terminates external processes automatically), then retry.";
                }
            }
        } catch {
            // Unknown non-GrowFast service
        }
        throw new Exception("Port 127.0.0.1:17440 is currently occupied. " + hint);
    }

    private static void VerifyServerSyntax(string nodeExe, string serverMjs) {
        var psi = new ProcessStartInfo(nodeExe, "--check \"" + serverMjs + "\"") {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardError = true,
        };
        psi.EnvironmentVariables.Remove("NODE_OPTIONS");
        psi.EnvironmentVariables.Remove("NODE_PATH");
        using (var proc = Process.Start(psi)) {
            string err = proc.StandardError.ReadToEnd();
            proc.WaitForExit(10000);
            if (proc.ExitCode != 0) {
                throw new Exception("server.mjs verification failed: " + err);
            }
        }
    }

    private static void RegisterUserInstallEntries(string installDir) {
        string trayExe = Path.Combine(installDir, "GrowFastPrintingService.exe");
        string uninstallExe = Path.Combine(installDir, "Uninstall.exe");

        using (var runKey = Registry.CurrentUser.CreateSubKey(RunKeyPath)) {
            runKey.SetValue(RunValueName, "\"" + trayExe + "\" --tray", RegistryValueKind.String);
        }
        using (var unKey = Registry.CurrentUser.CreateSubKey(UninstallKeyPath)) {
            unKey.SetValue("DisplayName", "GrowFast Print Bridge", RegistryValueKind.String);
            unKey.SetValue("DisplayVersion", AppVersion, RegistryValueKind.String);
            unKey.SetValue("Publisher", "GrowFast", RegistryValueKind.String);
            unKey.SetValue("InstallLocation", installDir, RegistryValueKind.String);
            unKey.SetValue("DisplayIcon", trayExe, RegistryValueKind.String);
            unKey.SetValue("UninstallString", "\"" + uninstallExe + "\" --uninstall", RegistryValueKind.String);
            unKey.SetValue("QuietUninstallString", "\"" + uninstallExe + "\" --uninstall --silent", RegistryValueKind.String);
            unKey.SetValue("NoModify", 1, RegistryValueKind.DWord);
            unKey.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        }

        string startMenuDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.Programs),
            "GrowFast"
        );
        Directory.CreateDirectory(startMenuDir);
        string shortcutPath = Path.Combine(startMenuDir, "GrowFast Printing Service.lnk");
        CreateShortcut(shortcutPath, trayExe, installDir, "GrowFast Printing Service v" + AppVersion);
    }

    private static void RemoveUserInstallEntries() {
        try {
            using (var runKey = Registry.CurrentUser.OpenSubKey(RunKeyPath, true)) {
                if (runKey != null) runKey.DeleteValue(RunValueName, false);
            }
        } catch {}
        try {
            Registry.CurrentUser.DeleteSubKeyTree(UninstallKeyPath, false);
        } catch {}
        try {
            string startMenuDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.Programs),
                "GrowFast"
            );
            string shortcutPath = Path.Combine(startMenuDir, "GrowFast Printing Service.lnk");
            if (File.Exists(shortcutPath)) File.Delete(shortcutPath);
            if (Directory.Exists(startMenuDir) && Directory.GetFiles(startMenuDir).Length == 0 && Directory.GetDirectories(startMenuDir).Length == 0) {
                Directory.Delete(startMenuDir);
            }
        } catch {}
    }

    private static void CreateShortcut(string shortcutPath, string targetPath, string workingDir, string description) {
        try {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            dynamic shell = Activator.CreateInstance(shellType);
            dynamic shortcut = shell.CreateShortcut(shortcutPath);
            shortcut.TargetPath = targetPath;
            shortcut.WorkingDirectory = workingDir;
            shortcut.Description = description;
            shortcut.Save();
        } catch {
            // Non-fatal shortcut creation failure
        }
    }

    private static void StartTrayService(string installDir) {
        var psi = new ProcessStartInfo(Path.Combine(installDir, "GrowFastPrintingService.exe"), "--tray") {
            WorkingDirectory = installDir,
            UseShellExecute = false,
            CreateNoWindow = false,
        };
        Process.Start(psi);
    }

    private static string VerifyBridgeHealthAndPrinters() {
        using (var http = new HttpClient { Timeout = TimeSpan.FromSeconds(3) }) {
            for (int i = 0; i < 20; i++) {
                Thread.Sleep(600);
                try {
                    string h = http.GetStringAsync("http://127.0.0.1:17440/health").GetAwaiter().GetResult();
                    if (!h.Contains("\"version\":\"" + AppVersion + "\"") || !h.Contains("\"windows-driver\"")) {
                        continue;
                    }
                    string p = http.GetStringAsync("http://127.0.0.1:17440/printers").GetAwaiter().GetResult();
                    var match = Regex.Match(p, "\"recommendedPrinter\"\\s*:\\s*\"([^\"]+)\"");
                    if (match.Success) {
                        return "Bridge v" + AppVersion + " active; detected printer: " + match.Groups[1].Value;
                    }
                    if (p.Contains("\"selectionRequired\":true")) {
                        return "Bridge v" + AppVersion + " active; multiple TE244 printers found — double-click the tray icon to select your counter printer.";
                    }
                    if (p.Contains("\"driverInstalled\":false")) {
                        return "Bridge v" + AppVersion + " active; official Seagull TSC TE244 driver is still required before printing.";
                    }
                    return "Bridge v" + AppVersion + " active; connect and turn on TSC TE244 via USB.";
                } catch {
                    // Retry polling until startup finishes
                }
            }
        }
        throw new Exception("Bridge service did not respond on http://127.0.0.1:17440/health within timeout.");
    }

    private static string ComputeFileSha256(string filePath) {
        using (var sha = SHA256.Create())
        using (var fs = File.OpenRead(filePath)) {
            return BytesToHex(sha.ComputeHash(fs));
        }
    }

    private static string BytesToHex(byte[] bytes) {
        var sb = new StringBuilder(bytes.Length * 2);
        foreach (byte b in bytes) sb.Append(b.ToString("x2"));
        return sb.ToString();
    }
}
