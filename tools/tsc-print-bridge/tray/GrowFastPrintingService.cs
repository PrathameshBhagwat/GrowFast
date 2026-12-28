using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Management;
using System.Net;
using System.Net.NetworkInformation;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("GrowFast Printing Service")]
[assembly: System.Reflection.AssemblyProduct("GrowFast Print Bridge")]
[assembly: System.Reflection.AssemblyCompany("GrowFast")]
[assembly: System.Reflection.AssemblyVersion("2.1.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("2.1.0.0")]

internal sealed class DiscoveredPrinter {
    public string Name { get; set; }
    public string DriverName { get; set; }
    public string PortName { get; set; }
    public uint QueueStatus { get; set; }
    public uint JobCount { get; set; }
    public bool UsbPresent { get; set; }
    public bool IsCompatibleUsb { get; set; }
    public bool IsReady { get; set; }
    public string StatusLabel { get; set; }
}

internal sealed class DiscoveryResult {
    public bool DriverInstalled { get; set; }
    public List<DiscoveredPrinter> CompatiblePrinters { get; set; }
    public string SavedPrinterName { get; set; }
    public string EffectivePrinterName { get; set; }
    public bool SelectionRequired { get; set; }
    public bool SavedPrinterMissing { get; set; }
    public string ProfileSummary { get; set; }
    public string ProfileError { get; set; }
    public bool Port17440OccupiedByOther { get; set; }
}

internal sealed class TrayServiceForm : Form {
    private const string AppVersion = "2.1.0";
    private const int BridgePort = 17440;

    private readonly Color ink = Color.FromArgb(18, 43, 61);
    private readonly Color teal = Color.FromArgb(0, 110, 93);
    private readonly Color amber = Color.FromArgb(180, 98, 12);
    private readonly Color red = Color.FromArgb(162, 48, 44);
    private readonly Color cardBg = Color.FromArgb(241, 247, 246);

    private readonly Label bridgeStatusLabel;
    private readonly Label printerStatusLabel;
    private readonly Label detailsLabel;
    private readonly ComboBox printerDropdown;
    private readonly Button confirmPrinterBtn;
    private readonly Button refreshBtn;
    private readonly Button toggleBridgeBtn;
    private readonly Button logsBtn;
    private readonly Button aboutBtn;
    private readonly Button exitBtn;

    private readonly NotifyIcon trayIcon;
    private readonly ToolStripMenuItem trayBridgeItem;
    private readonly ToolStripMenuItem trayPrinterItem;
    private readonly ToolStripMenuItem trayToggleItem;

    private readonly Icon appIcon;
    private readonly bool startMinimized;

    private Process childProcess;
    private bool bridgeRunning;
    private bool bridgeStopping;
    private bool exiting;
    private DiscoveryResult lastDiscovery;

    private static readonly string AppDir = AppDomain.CurrentDomain.BaseDirectory;
    private static readonly string LogDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "GrowFast",
        "PrintBridge"
    );
    private static readonly string SelectionFile = Path.Combine(LogDir, "printer-selection.json");

    [STAThread]
    private static void Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        string userSid = WindowsIdentity.GetCurrent().User != null
            ? WindowsIdentity.GetCurrent().User.Value
            : "interactive";
        string mutexName = "Local\\GrowFastPrintingService_2_1_0_" + userSid;
        string showEventName = "Local\\GrowFastPrintingService_ShowUI_" + userSid;

        bool createdNew;
        using (var instanceMutex = new Mutex(true, mutexName, out createdNew)) {
            if (!createdNew) {
                try {
                    using (var ev = EventWaitHandle.OpenExisting(showEventName)) {
                        ev.Set();
                    }
                } catch {
                    // Ignore if existing instance hasn't created handle yet
                }
                return;
            }

            bool trayMode = Array.Exists(args, a => string.Equals(a, "--tray", StringComparison.OrdinalIgnoreCase));
            using (var showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, showEventName))
            using (var form = new TrayServiceForm(trayMode, showEvent)) {
                if (trayMode) {
                    form.WindowState = FormWindowState.Minimized;
                    form.ShowInTaskbar = false;
                    // Force handle creation cleanly for BeginInvoke/Tray without flashing window
                    var unused = form.Handle;
                    form.BeginInvoke((Action)(() => form.InitializeOnStart()));
                    Application.Run();
                } else {
                    Application.Run(form);
                }
            }
        }
    }

    private TrayServiceForm(bool trayMode, EventWaitHandle showEvent) {
        startMinimized = trayMode;
        appIcon = CreateBrandIcon();
        Icon = appIcon;

        Text = "GrowFast Printing Service  v" + AppVersion;
        Font = new Font("Segoe UI", 9.5f);
        ForeColor = ink;
        BackColor = Color.White;
        ClientSize = new Size(560, 445);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        StartPosition = FormStartPosition.CenterScreen;
        MaximizeBox = false;

        var header = new Panel {
            Bounds = new Rectangle(0, 0, 560, 62),
            BackColor = teal,
        };
        Controls.Add(header);
        var brand = new Label {
            Bounds = new Rectangle(22, 10, 400, 24),
            Text = "GROWFAST PRINTING SERVICE",
            ForeColor = Color.White,
            Font = new Font("Segoe UI", 12f, FontStyle.Bold),
            BackColor = Color.Transparent,
        };
        header.Controls.Add(brand);
        var sub = new Label {
            Bounds = new Rectangle(22, 35, 480, 18),
            Text = "Version " + AppVersion + "  ·  Windows Driver Spooling  ·  127.0.0.1:" + BridgePort,
            ForeColor = Color.FromArgb(215, 240, 236),
            Font = new Font("Segoe UI", 8.5f),
            BackColor = Color.Transparent,
        };
        header.Controls.Add(sub);

        bridgeStatusLabel = PlaceLabel("Bridge Connection: Checking...", 24, 78, 512, 24, FontStyle.Bold);
        printerStatusLabel = PlaceLabel("Printer Connection: Inspecting Windows queues...", 24, 106, 512, 24, FontStyle.Bold);

        var infoPanel = new Panel {
            Bounds = new Rectangle(24, 138, 512, 108),
            BackColor = cardBg,
            Padding = new Padding(12),
        };
        Controls.Add(infoPanel);
        detailsLabel = new Label {
            Bounds = new Rectangle(12, 10, 488, 88),
            Text = "Discovering compatible USB TSC TE244 printers (USB001–USB005+)...",
            ForeColor = ink,
            Font = new Font("Segoe UI", 9f),
        };
        infoPanel.Controls.Add(detailsLabel);

        PlaceLabel("Target Printer Selection (Remembered per workstation):", 24, 258, 512, 20, FontStyle.Bold);
        printerDropdown = new ComboBox {
            Bounds = new Rectangle(24, 282, 376, 30),
            DropDownStyle = ComboBoxStyle.DropDownList,
            Enabled = false,
        };
        Controls.Add(printerDropdown);
        confirmPrinterBtn = PlaceButton("Save Printer", 408, 280, 128, 30, false);
        confirmPrinterBtn.Enabled = false;
        confirmPrinterBtn.Click += (s, e) => ConfirmSelectedPrinter();

        refreshBtn = PlaceButton("Refresh Status", 24, 330, 162, 38, false);
        refreshBtn.Click += async (s, e) => await RefreshAndMaybeStartAsync(false);

        toggleBridgeBtn = PlaceButton("Start Bridge", 196, 330, 168, 38, true);
        toggleBridgeBtn.Enabled = false;
        toggleBridgeBtn.Click += (s, e) => {
            if (childProcess == null) StartBridgeChild();
            else StopBridgeChild();
        };

        logsBtn = PlaceButton("Open Logs", 374, 330, 162, 38, false);
        logsBtn.Click += (s, e) => OpenDiagnosticLogs();

        aboutBtn = PlaceButton("About v" + AppVersion, 24, 384, 250, 36, false);
        aboutBtn.Click += (s, e) => ShowAboutDialog();

        exitBtn = PlaceButton("Exit Application", 286, 384, 250, 36, false);
        exitBtn.ForeColor = red;
        exitBtn.Click += (s, e) => ShutdownAndExit();

        // Tray menu setup
        var menu = new ContextMenuStrip();
        trayBridgeItem = new ToolStripMenuItem("Bridge: Starting...") { Enabled = false };
        trayPrinterItem = new ToolStripMenuItem("Printer: Inspecting...") { Enabled = false };
        var openItem = new ToolStripMenuItem("Open Status Window", null, (s, e) => RestoreFromTray());
        var refreshItem = new ToolStripMenuItem("Refresh Printer Status", null, async (s, e) => await RefreshAndMaybeStartAsync(false));
        trayToggleItem = new ToolStripMenuItem("Stop Bridge", null, (s, e) => {
            if (childProcess == null) StartBridgeChild();
            else StopBridgeChild();
        });
        var logsItem = new ToolStripMenuItem("Open Diagnostic Logs", null, (s, e) => OpenDiagnosticLogs());
        var aboutItem = new ToolStripMenuItem("About GrowFast v" + AppVersion, null, (s, e) => ShowAboutDialog());
        var exitItem = new ToolStripMenuItem("Exit Application", null, (s, e) => ShutdownAndExit());

        menu.Items.AddRange(new ToolStripItem[] {
            trayBridgeItem,
            trayPrinterItem,
            new ToolStripSeparator(),
            openItem,
            refreshItem,
            trayToggleItem,
            new ToolStripSeparator(),
            logsItem,
            aboutItem,
            new ToolStripSeparator(),
            exitItem,
        });

        trayIcon = new NotifyIcon {
            Icon = appIcon,
            Text = "GrowFast Printing Service v" + AppVersion,
            ContextMenuStrip = menu,
            Visible = true,
        };
        trayIcon.DoubleClick += (s, e) => RestoreFromTray();

        // Background listener so clicking Start Menu brings open tray app to foreground
        ThreadPool.RegisterWaitForSingleObject(
            showEvent,
            (state, timedOut) => {
                if (!timedOut && !IsDisposed) {
                    Post(() => RestoreFromTray());
                }
            },
            null,
            -1,
            false
        );

        Shown += async (s, e) => {
            if (!startMinimized) {
                await InitializeOnStartAsync();
            }
        };

        FormClosing += (s, e) => {
            if (!exiting && e.CloseReason == CloseReason.UserClosing) {
                e.Cancel = true;
                ShowInTaskbar = false;
                Hide();
                return;
            }
            StopBridgeChildSync();
            trayIcon.Visible = false;
        };
    }

    private async void InitializeOnStart() {
        await InitializeOnStartAsync();
    }

    private async Task InitializeOnStartAsync() {
        await RefreshAndMaybeStartAsync(true);
    }

    private Label PlaceLabel(string text, int x, int y, int w, int h, FontStyle style) {
        var lbl = new Label {
            Bounds = new Rectangle(x, y, w, h),
            Text = text,
            Font = new Font("Segoe UI", 9.5f, style),
        };
        Controls.Add(lbl);
        return lbl;
    }

    private Button PlaceButton(string text, int x, int y, int w, int h, bool primary) {
        var btn = new Button {
            Bounds = new Rectangle(x, y, w, h),
            Text = text,
            FlatStyle = FlatStyle.Flat,
            Cursor = Cursors.Hand,
        };
        if (primary) {
            btn.BackColor = teal;
            btn.ForeColor = Color.White;
            btn.FlatAppearance.BorderSize = 0;
        } else {
            btn.BackColor = Color.FromArgb(245, 247, 249);
            btn.ForeColor = ink;
            btn.FlatAppearance.BorderColor = Color.FromArgb(210, 218, 226);
        }
        Controls.Add(btn);
        return btn;
    }

    private static Icon CreateBrandIcon() {
        using (var bmp = new Bitmap(32, 32))
        using (var g = Graphics.FromImage(bmp)) {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            using (var bgBrush = new SolidBrush(Color.FromArgb(0, 110, 93))) {
                g.FillEllipse(bgBrush, 1, 1, 30, 30);
            }
            using (var font = new Font("Segoe UI", 13f, FontStyle.Bold))
            using (var fgBrush = new SolidBrush(Color.White)) {
                var sf = new StringFormat {
                    Alignment = StringAlignment.Center,
                    LineAlignment = StringAlignment.Center,
                };
                g.DrawString("G", font, fgBrush, new RectangleF(0, 1, 32, 31), sf);
            }
            return Icon.FromHandle(bmp.GetHicon());
        }
    }

    private void RestoreFromTray() {
        ShowInTaskbar = true;
        if (!Visible) Show();
        WindowState = FormWindowState.Normal;
        Activate();
    }

    private void ShutdownAndExit() {
        exiting = true;
        StopBridgeChildSync();
        trayIcon.Visible = false;
        Close();
        Application.Exit();
    }

    private static string ReadSavedPrinterName() {
        try {
            if (!File.Exists(SelectionFile)) return null;
            string json = File.ReadAllText(SelectionFile, Encoding.UTF8);
            var match = Regex.Match(json, "\"selectedPrinter\"\\s*:\\s*\"([^\"]+)\"");
            if (!match.Success) return null;
            string val = Regex.Unescape(match.Groups[1].Value).Trim();
            return string.IsNullOrEmpty(val) ? null : val;
        } catch {
            return null;
        }
    }

    private static void SaveSelectedPrinterName(string printerName, string portName) {
        Directory.CreateDirectory(LogDir);
        string escName = (printerName ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
        string escPort = (portName ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
        string json = "{\"selectedPrinter\":\"" + escName + "\",\"portName\":\"" + escPort + "\",\"updatedAt\":\"" + DateTime.UtcNow.ToString("o") + "\"}\n";
        File.WriteAllText(SelectionFile, json, new UTF8Encoding(false));
    }

    private static bool IsUsbPort(string portName) {
        return !string.IsNullOrEmpty(portName) && Regex.IsMatch(portName.Trim(), "^USB\\d+$", RegexOptions.IgnoreCase);
    }

    private DiscoveryResult InspectWindowsPrinters() {
        var result = new DiscoveryResult {
            CompatiblePrinters = new List<DiscoveredPrinter>(),
            SavedPrinterName = ReadSavedPrinterName(),
        };

        var usbDeviceIds = new List<string>();
        try {
            using (var usbSearch = new ManagementObjectSearcher(
                "root\\CIMV2",
                "SELECT DeviceID, ConfigManagerErrorCode FROM Win32_PnPEntity WHERE Present = TRUE"
            ))
            using (var usbItems = usbSearch.Get()) {
                foreach (ManagementObject u in usbItems) {
                    string devId = Convert.ToString(u["DeviceID"]) ?? "";
                    uint errCode = u["ConfigManagerErrorCode"] != null ? Convert.ToUInt32(u["ConfigManagerErrorCode"]) : 99;
                    if (errCode == 0 && (devId.IndexOf("USBPRINT\\", StringComparison.OrdinalIgnoreCase) >= 0 &&
                        devId.IndexOf("TE", StringComparison.OrdinalIgnoreCase) >= 0 &&
                        devId.IndexOf("244", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        devId.IndexOf("VID_1203", StringComparison.OrdinalIgnoreCase) >= 0)) {
                        usbDeviceIds.Add(devId);
                    }
                }
            }
        } catch {
            // Best-effort PnP hint; printer queue status still checked directly below
        }

        try {
            using (var drvSearch = new ManagementObjectSearcher(@"root\StandardCimv2", "SELECT Name FROM MSFT_PrinterDriver"))
            using (var drvList = drvSearch.Get()) {
                foreach (ManagementObject drv in drvList) {
                    string dName = Convert.ToString(drv["Name"]) ?? "";
                    if (Regex.IsMatch(dName, @"(?i)\bTE[- ]?244\b")) {
                        result.DriverInstalled = true;
                        break;
                    }
                }
            }
        } catch {
            // Fallback to Win32_Printer check below
        }

        using (var search = new ManagementObjectSearcher(@"root\StandardCimv2", "SELECT * FROM MSFT_Printer"))
        using (var printers = search.Get()) {
            foreach (ManagementObject queue in printers) {
                string name = (Convert.ToString(queue["Name"]) ?? "").Trim();
                string driver = (Convert.ToString(queue["DriverName"]) ?? "").Trim();
                string port = (Convert.ToString(queue["PortName"]) ?? "").Trim();
                if (!Regex.IsMatch(driver, @"(?i)\bTE[- ]?244\b")) continue;
                if (Regex.IsMatch(name + " " + driver, @"(?i)microsoft print to pdf|onenote|xps|fax")) continue;

                result.DriverInstalled = true;
                bool isUsb = IsUsbPort(port);
                uint status = queue["PrinterStatus"] != null ? Convert.ToUInt32(queue["PrinterStatus"]) : 2;
                uint jobs = queue["JobCount"] != null ? Convert.ToUInt32(queue["JobCount"]) : 0;
                bool usbPresent = isUsb && usbDeviceIds.Count > 0;

                if (isUsb) {
                    var entry = new DiscoveredPrinter {
                        Name = name,
                        DriverName = driver,
                        PortName = port,
                        QueueStatus = status,
                        JobCount = jobs,
                        UsbPresent = usbPresent,
                        IsCompatibleUsb = true,
                        IsReady = status == 0 && jobs == 0 && usbPresent,
                        StatusLabel = !usbPresent
                            ? "Printer Offline (Check USB & Power)"
                            : (status != 0 ? "Printer Not Ready (Status " + status + ")" : (jobs > 0 ? "Printer Busy (" + jobs + " pending)" : "Printer Connected")),
                    };
                    result.CompatiblePrinters.Add(entry);
                }
            }
        }

        if (result.CompatiblePrinters.Count == 1) {
            var sole = result.CompatiblePrinters[0];
            if (string.IsNullOrEmpty(result.SavedPrinterName) ||
                string.Equals(result.SavedPrinterName, sole.Name, StringComparison.OrdinalIgnoreCase)) {
                result.EffectivePrinterName = sole.Name;
                if (string.IsNullOrEmpty(result.SavedPrinterName)) {
                    SaveSelectedPrinterName(sole.Name, sole.PortName);
                    result.SavedPrinterName = sole.Name;
                }
            } else {
                // Saved workstation printer differs from sole visible printer -> never silently switch!
                result.SavedPrinterMissing = true;
                result.SelectionRequired = true;
            }
        } else if (result.CompatiblePrinters.Count > 1) {
            foreach (var p in result.CompatiblePrinters) {
                if (!string.IsNullOrEmpty(result.SavedPrinterName) &&
                    string.Equals(p.Name, result.SavedPrinterName, StringComparison.OrdinalIgnoreCase)) {
                    result.EffectivePrinterName = p.Name;
                    break;
                }
            }
            if (string.IsNullOrEmpty(result.EffectivePrinterName)) {
                result.SelectionRequired = true;
                result.SavedPrinterMissing = !string.IsNullOrEmpty(result.SavedPrinterName);
            }
        }

        if (!string.IsNullOrEmpty(result.EffectivePrinterName)) {
            try {
                GrowFastDriver.Submit(result.EffectivePrinterName, null);
                result.ProfileSummary = GrowFastDriver.Profile;
            } catch (Exception ex) {
                result.ProfileError = ex.Message;
            }
        }

        if (childProcess == null) {
            foreach (var ep in IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners()) {
                if (ep.Port == BridgePort && (ep.Address.Equals(IPAddress.Loopback) || ep.Address.Equals(IPAddress.Any))) {
                    result.Port17440OccupiedByOther = true;
                    break;
                }
            }
        }

        return result;
    }

    private async Task RefreshAndMaybeStartAsync(bool autoStartOnLaunch) {
        refreshBtn.Enabled = false;
        var discovery = await Task.Run(() => InspectWindowsPrinters());
        if (IsDisposed) return;

        lastDiscovery = discovery;
        UpdateUiFromDiscovery(discovery);

        if (autoStartOnLaunch && childProcess == null) {
            if (!discovery.Port17440OccupiedByOther) {
                StartBridgeChild();
            }
            if (discovery.SelectionRequired && startMinimized) {
                trayIcon.ShowBalloonTip(
                    5000,
                    "GrowFast Printer Selection Required",
                    "Multiple TSC TE244 printers detected. Double-click the tray icon to confirm your printer.",
                    ToolTipIcon.Info
                );
            }
        }
        refreshBtn.Enabled = true;
    }

    private void UpdateUiFromDiscovery(DiscoveryResult d) {
        printerDropdown.Items.Clear();
        foreach (var p in d.CompatiblePrinters) {
            printerDropdown.Items.Add(p.Name + " (" + p.PortName + ")");
        }

        if (d.CompatiblePrinters.Count > 0) {
            int idx = -1;
            if (!string.IsNullOrEmpty(d.EffectivePrinterName)) {
                for (int i = 0; i < d.CompatiblePrinters.Count; i++) {
                    if (string.Equals(d.CompatiblePrinters[i].Name, d.EffectivePrinterName, StringComparison.OrdinalIgnoreCase)) {
                        idx = i;
                        break;
                    }
                }
            }
            if (idx >= 0) {
                printerDropdown.SelectedIndex = idx;
            } else if (printerDropdown.Items.Count > 0) {
                printerDropdown.SelectedIndex = 0;
            }
        }

        printerDropdown.Enabled = d.CompatiblePrinters.Count > 0;
        confirmPrinterBtn.Enabled = d.CompatiblePrinters.Count > 0;

        if (!d.DriverInstalled) {
            printerStatusLabel.Text = "Printer Driver Required — Official Seagull TSC TE244 Not Found";
            printerStatusLabel.ForeColor = red;
            detailsLabel.Text =
                "No compatible TSC TE244 Windows driver is installed.\r\n" +
                "1. Connect your TSC TE244 label printer to a USB port and power it ON.\r\n" +
                "2. Install the official Seagull Scientific TSC TE244 Windows driver.\r\n" +
                "3. Click Refresh Status.";
            trayPrinterItem.Text = "Printer: Driver Required";
        } else if (d.CompatiblePrinters.Count == 0) {
            printerStatusLabel.Text = "Printer Offline — Connect TSC TE244 via USB";
            printerStatusLabel.ForeColor = amber;
            detailsLabel.Text =
                "The TSC TE244 driver is installed, but no active USB printer queue (USB001–USB005+) was found.\r\n" +
                "Connect the printer USB cable, switch it on, and click Refresh Status.";
            trayPrinterItem.Text = "Printer: Not Detected on USB";
        } else if (d.SelectionRequired) {
            printerStatusLabel.Text = d.SavedPrinterMissing
                ? "Saved Printer Missing (" + d.SavedPrinterName + ") — Confirm Printer"
                : "Multiple TSC TE244 Printers Found — Select Printer Below";
            printerStatusLabel.ForeColor = amber;
            detailsLabel.Text =
                "Detected " + d.CompatiblePrinters.Count + " compatible USB TSC TE244 queues.\r\n" +
                "Select your counter printer from the dropdown below and click Save Printer.\r\n" +
                "GrowFast never switches printers silently.";
            trayPrinterItem.Text = "Printer: Selection Required";
        } else {
            var selected = d.CompatiblePrinters.Find(
                p => string.Equals(p.Name, d.EffectivePrinterName, StringComparison.OrdinalIgnoreCase)
            );
            if (selected != null && selected.IsReady && string.IsNullOrEmpty(d.ProfileError)) {
                printerStatusLabel.Text = "Printer Connected: " + selected.Name + " (" + selected.PortName + " · Ready)";
                printerStatusLabel.ForeColor = teal;
                detailsLabel.Text =
                    (d.ProfileSummary ?? ("Windows queue: " + selected.Name + " | " + selected.PortName)) + "\r\n" +
                    "Active user profile verified (40 × 40 mm, 203 dpi, 100%, 1 copy).";
                trayPrinterItem.Text = "Printer Connected: " + selected.Name + " (" + selected.PortName + ")";
            } else if (!string.IsNullOrEmpty(d.ProfileError)) {
                printerStatusLabel.Text = "Printer Profile Check Failed (" + d.ProfileError + ")";
                printerStatusLabel.ForeColor = red;
                detailsLabel.Text =
                    "Active Windows printer preferences for " + d.EffectivePrinterName + " do not match 40 × 40 mm, 203 dpi, Portrait, 100%, 1 copy.\r\n" +
                    "Verify Quick Drycleaning Preferences and click Refresh Status.";
                trayPrinterItem.Text = "Printer: Profile Check Required";
            } else if (selected != null) {
                printerStatusLabel.Text = selected.StatusLabel + " (" + selected.PortName + ")";
                printerStatusLabel.ForeColor = amber;
                detailsLabel.Text =
                    "Queue: " + selected.Name + " on " + selected.PortName + " (Pending jobs: " + selected.JobCount + ")\r\n" +
                    "Ensure TSC TE244 is powered on with USB connected, steady green light, and empty queue.";
                trayPrinterItem.Text = "Printer: " + selected.StatusLabel;
            }
        }

        UpdateBridgeStatusLabels(d.Port17440OccupiedByOther);
    }

    private void ConfirmSelectedPrinter() {
        if (lastDiscovery == null || printerDropdown.SelectedIndex < 0 ||
            printerDropdown.SelectedIndex >= lastDiscovery.CompatiblePrinters.Count) {
            return;
        }
        var chosen = lastDiscovery.CompatiblePrinters[printerDropdown.SelectedIndex];
        SaveSelectedPrinterName(chosen.Name, chosen.PortName);
        MessageBox.Show(
            "Saved counter printer:\r\n" + chosen.Name + " (" + chosen.PortName + ")",
            "GrowFast Printing Service",
            MessageBoxButtons.OK,
            MessageBoxIcon.Information
        );
        var unusedTask = RefreshAndMaybeStartAsync(false);
    }

    private void UpdateBridgeStatusLabels(bool portOccupiedByOther) {
        if (childProcess != null && bridgeRunning) {
            bridgeStatusLabel.Text = "Bridge Connected: Running on 127.0.0.1:" + BridgePort + " (v" + AppVersion + ")";
            bridgeStatusLabel.ForeColor = teal;
            toggleBridgeBtn.Text = "Stop Bridge";
            toggleBridgeBtn.Enabled = !bridgeStopping;
            trayBridgeItem.Text = "Bridge Connected (127.0.0.1:" + BridgePort + ")";
            trayToggleItem.Text = "Stop Bridge";
            trayIcon.Text = "GrowFast Printing Service v" + AppVersion + " (Connected)";
        } else if (portOccupiedByOther) {
            bridgeStatusLabel.Text = "Port 17440 Busy — Close Other Bridge Instance First";
            bridgeStatusLabel.ForeColor = red;
            toggleBridgeBtn.Text = "Start Bridge";
            toggleBridgeBtn.Enabled = true;
            trayBridgeItem.Text = "Bridge: Port 17440 Busy";
            trayToggleItem.Text = "Start Bridge";
            trayIcon.Text = "GrowFast Printing Service v" + AppVersion + " (Port Busy)";
        } else {
            bridgeStatusLabel.Text = "Bridge Stopped — Not listening on 127.0.0.1:" + BridgePort;
            bridgeStatusLabel.ForeColor = amber;
            toggleBridgeBtn.Text = "Start Bridge";
            toggleBridgeBtn.Enabled = true;
            trayBridgeItem.Text = "Bridge: Stopped";
            trayToggleItem.Text = "Start Bridge";
            trayIcon.Text = "GrowFast Printing Service v" + AppVersion + " (Stopped)";
        }
    }

    private static bool VerifyBundledRuntimeHash(out string error) {
        error = null;
        string nodePath = Path.Combine(AppDir, "node.exe");
        string shaPath = Path.Combine(AppDir, "runtime.sha256");
        string serverPath = Path.Combine(AppDir, "server.mjs");
        if (!File.Exists(nodePath) || !File.Exists(shaPath) || !File.Exists(serverPath)) {
            error = "Missing bundled runtime files in " + AppDir;
            return false;
        }
        try {
            string expected = File.ReadAllText(shaPath, Encoding.UTF8).Split(new[] { ' ', '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0].Trim();
            using (var sha = SHA256.Create())
            using (var fs = File.OpenRead(nodePath)) {
                byte[] bytes = sha.ComputeHash(fs);
                var sb = new StringBuilder(64);
                foreach (byte b in bytes) sb.Append(b.ToString("x2"));
                string actual = sb.ToString();
                if (!string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase)) {
                    error = "Bundled Node runtime integrity check failed.";
                    return false;
                }
            }
            return true;
        } catch (Exception ex) {
            error = ex.Message;
            return false;
        }
    }

    private void StartBridgeChild() {
        if (childProcess != null) return;
        string hashErr;
        if (!VerifyBundledRuntimeHash(out hashErr)) {
            bridgeStatusLabel.Text = "Bridge Error: " + hashErr;
            bridgeStatusLabel.ForeColor = red;
            return;
        }

        bridgeStopping = false;
        bridgeRunning = false;
        bridgeStatusLabel.Text = "Bridge Status: Starting local service...";
        bridgeStatusLabel.ForeColor = ink;
        toggleBridgeBtn.Enabled = false;

        var psi = new ProcessStartInfo(Path.Combine(AppDir, "node.exe"), "\"server.mjs\" --desktop --installed") {
            WorkingDirectory = AppDir,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
        };
        psi.EnvironmentVariables.Remove("NODE_OPTIONS");
        psi.EnvironmentVariables.Remove("NODE_PATH");
        psi.EnvironmentVariables["GROWFAST_BRIDGE_LOG_DIR"] = LogDir;

        var proc = new Process { StartInfo = psi, EnableRaisingEvents = true };
        childProcess = proc;
        proc.OutputDataReceived += (s, e) => {
            if (e.Data != null) Post(() => {
                if (childProcess == proc && !bridgeStopping) OnBridgeOutput(e.Data);
            });
        };
        proc.Exited += (s, e) => Post(() => {
            if (childProcess == proc) OnBridgeExited(proc.ExitCode);
        });
        try {
            if (!proc.Start()) throw new Exception("Failed to launch bundled runtime");
            proc.BeginOutputReadLine();
            proc.BeginErrorReadLine();
        } catch {
            OnBridgeExited(-1);
        }
    }

    private void OnBridgeOutput(string line) {
        if (line == "LISTENING") {
            bridgeRunning = true;
            UpdateBridgeStatusLabels(false);
        } else if (line.StartsWith("QUEUED ")) {
            trayIcon.Text = "GrowFast v" + AppVersion + " — Sent " + line.Substring(7) + " tag(s)";
        } else if (line.StartsWith("STOP ")) {
            bridgeStatusLabel.Text = "Bridge Notice: " + line;
            bridgeStatusLabel.ForeColor = red;
        }
    }

    private void StopBridgeChild() {
        if (childProcess == null || bridgeStopping) return;
        bridgeStopping = true;
        toggleBridgeBtn.Enabled = false;
        bridgeStatusLabel.Text = "Bridge Status: Stopping cleanly...";
        try {
            childProcess.StandardInput.Close();
        } catch {
            // Ignore closed stream
        }
    }

    private void StopBridgeChildSync() {
        var proc = childProcess;
        if (proc == null) return;
        bridgeStopping = true;
        try {
            proc.StandardInput.Close();
            if (!proc.WaitForExit(3500)) {
                proc.Kill();
            }
        } catch {
            // Ignore during exit cleanup
        } finally {
            try { proc.Dispose(); } catch {}
            childProcess = null;
            bridgeRunning = false;
        }
    }

    private void OnBridgeExited(int exitCode) {
        bool wasPortBusy = exitCode == 44;
        try { if (childProcess != null) childProcess.Dispose(); } catch {}
        childProcess = null;
        bridgeRunning = false;
        bridgeStopping = false;
        UpdateBridgeStatusLabels(wasPortBusy);
    }

    private void OpenDiagnosticLogs() {
        Directory.CreateDirectory(LogDir);
        Process.Start(new ProcessStartInfo("explorer.exe", "\"" + LogDir + "\"") { UseShellExecute = true });
    }

    private void ShowAboutDialog() {
        MessageBox.Show(
            "GrowFast Printing Service\r\n" +
            "Installed Version: " + AppVersion + "\r\n" +
            "Local Endpoint: http://127.0.0.1:" + BridgePort + "\r\n" +
            "Allowed Web Origin: https://app.superdrycleaning.com\r\n" +
            "Printing Mode: Active Windows Driver Profile (203 DPI GDI)\r\n" +
            "Build Signature: Unsigned\r\n\r\n" +
            "Runs in the user session so your Windows Quick Drycleaning printer preferences apply automatically.",
            "About GrowFast Printing Service v" + AppVersion,
            MessageBoxButtons.OK,
            MessageBoxIcon.Information
        );
    }

    private void Post(Action action) {
        if (IsDisposed || !IsHandleCreated) return;
        try { BeginInvoke(action); } catch (InvalidOperationException) {}
    }
}
