using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Windows.Forms;

internal static class TerminalPickerWindow
{
    private const uint OwnerWindow = 4;
    private const int ConfirmButtonId = 1;
    private const int YesButtonId = 6;
    private const uint KeyUp = 2;
    private const uint Unicode = 4;

    [StructLayout(LayoutKind.Sequential)]
    private struct KeyboardInput
    {
        public ushort Key, ScanCode;
        public uint Flags, Time;
        public UIntPtr ExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MouseInput
    {
        public int X, Y;
        public uint MouseData, Flags, Time;
        public UIntPtr ExtraInfo;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputData
    {
        [FieldOffset(0)] public KeyboardInput Keyboard;
        [FieldOffset(0)] public MouseInput Mouse;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct Input
    {
        public uint Type;
        public InputData Data;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct GuiThreadInfo
    {
        public uint Size, Flags;
        public IntPtr Active, Focus, Capture, MenuOwner, MoveSize, Caret;
        public int Left, Top, Right, Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowRect
    {
        public int Left, Top, Right, Bottom;
    }

    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr window, out WindowRect rect);
    [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr window, uint relation);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr window, uint message, IntPtr param, IntPtr value);
    [DllImport("user32.dll")] private static extern IntPtr GetDlgItem(IntPtr dialog, int id);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] private static extern bool GetGUIThreadInfo(uint thread, ref GuiThreadInfo info);
    [DllImport("user32.dll")] private static extern uint SendInput(uint count, Input[] inputs, int size);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool RegisterHotKey(IntPtr window, int id, uint modifiers, uint key);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool UnregisterHotKey(IntPtr window, int id);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsWindowEnabled(IntPtr window);
    [DllImport("user32.dll")] private static extern bool IsChild(IntPtr parent, IntPtr window);
    [DllImport("user32.dll")] private static extern IntPtr GetParent(IntPtr window);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr window);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr window, StringBuilder name, int capacity);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr window, StringBuilder text, int capacity);
    private delegate bool EnumerateWindow(IntPtr window, IntPtr extra);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, EnumerateWindow callback, IntPtr extra);
    [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW", CharSet = CharSet.Unicode, ExactSpelling = true)]
    private static extern IntPtr ReadText(IntPtr window, uint message, UIntPtr size, StringBuilder value, uint flags, uint timeout, out UIntPtr result);

    [STAThread]
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length == 1 && args[0] == "--check")
            {
                if (!MatchesSuggestedFileName("chart.svg", "chart.svg") ||
                    !MatchesSuggestedFileName("chart", "chart.svg") ||
                    MatchesSuggestedFileName("other.svg", "chart.svg") ||
                    !MatchesSuggestedFileName("20261121T051200Z_Virtual_0123456789ab.swb", null) ||
                    !SameFolderAddress(@"D:\\Example\\", @"d:\\example") ||
                    SameFolderAddress(@"D:\\Example", @"D:\\Other"))
                    throw new InvalidOperationException("The expected native save filenames were not recognized.");
                WriteReceipt(new { ready = true });
                return 0;
            }
            if (Environment.GetEnvironmentVariable("GITHUB_ACTIONS") != "true" ||
                Environment.GetEnvironmentVariable("RUNNER_OS") != "Windows")
                throw new InvalidOperationException("The native probe requires the independent Windows CI desktop.");

            string phase = Environment.GetEnvironmentVariable("STARTER_E2E_PHASE");
            bool notification = phase == "windows-notification";
            bool toast = args.Length == 4 && args[1] == "ToastActivate";
            bool tray = args.Length == 3 && (args[1] == "TrayClick" || args[1] == "TrayForeground");
            if (notification && !toast && !tray)
                throw new ArgumentException("Expected a notification or tray check.");

            if (args.Length == 1 && args[0] == "--global-send")
            {
                DriveGlobalSend();
                return 0;
            }

            uint pid;
            if (args.Length == 4 && args[1] == "PluginWindows")
            {
                int count;
                if (Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT") != "github-hosted" ||
                    Environment.GetEnvironmentVariable("STARTER_E2E_PHASE") != "plugin-windows" ||
                    Environment.GetEnvironmentVariable("STARTER_E2E_VIRTUAL_ONLY") != "1" ||
                    Environment.GetEnvironmentVariable("STARTER_E2E_APP_PID") != args[0] ||
                    !uint.TryParse(args[0], out pid) || pid == 0 ||
                    String.IsNullOrWhiteSpace(args[2]) || !int.TryParse(args[3], out count) || count <= 0)
                    throw new ArgumentException("Expected the virtual workbench PID, plugin title and window count.");
                ReadPluginWindows(pid, args[2], count);
                return 0;
            }
            if (args.Length == 2 && (args[1] == "AnsiUp" || args[1] == "AnsiSequence"))
            {
                if (Environment.GetEnvironmentVariable("STARTER_E2E_PHASE") != "fresh" ||
                    Environment.GetEnvironmentVariable("STARTER_E2E_APP_PID") != args[0] ||
                    !uint.TryParse(args[0], out pid) || pid == 0)
                    throw new ArgumentException("Expected the application PID of the fresh desktop test.");
                DriveAnsi(pid, args[1]);
                return 0;
            }
            if (toast || tray || (args.Length == 3 && (args[1] == "TrayRecover" || args[1] == "SecondaryForeground")) ||
                (args.Length == 4 && args[1] == "ReadFocus"))
            {
                long handle;
                if ((!notification && (phase != "fresh" || toast)) ||
                    Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT") != "github-hosted" ||
                    Environment.GetEnvironmentVariable("STARTER_E2E_VIRTUAL_ONLY") != "1" ||
                    Environment.GetEnvironmentVariable("STARTER_E2E_APP_PID") != args[0] ||
                    !uint.TryParse(args[0], out pid) || pid == 0 ||
                    !long.TryParse(args[2], out handle) || handle <= 0 || !BelongsTo(new IntPtr(handle), pid))
                    throw new ArgumentException("Expected the owned virtual workbench.");
                var window = new IntPtr(handle);
                if (notification)
                {
                    string binary = Environment.GetEnvironmentVariable("STARTER_E2E_BINARY");
                    if (String.IsNullOrEmpty(binary) || !Path.IsPathRooted(binary) ||
                        !MatchesProcess((int)pid, Path.GetFullPath(binary)))
                        throw new InvalidOperationException("Expected the isolated test application.");
                }
                if (toast)
                {
                    if (!Regex.IsMatch(args[3], @"\A[0-9a-f]{12}\z") || IsWindowVisible(window))
                        throw new ArgumentException("Expected a hidden workbench and a test notification ID.");
                    ActivateToast(pid, window, "SWB-" + args[3]);
                }
                else if (args[1] == "SecondaryForeground")
                {
                    var other = GetForegroundWindow();
                    if (other == window || !IsWindowVisible(other) || !IsWindowEnabled(other))
                        throw new InvalidOperationException("Expected a distinct secondary workbench.");
                    RequireForeground(pid, other);
                    WriteReceipt(new { pid, handle = other.ToInt64() });
                }
                else if (args[1] == "ReadFocus")
                {
                    RequireForeground(pid, window);
                    ReadFocus(pid, window, args[3]);
                }
                else if (args[1] == "TrayClick" || args[1] == "TrayRecover")
                {
                    if (IsWindowVisible(window)) throw new InvalidOperationException("Main window is visible.");
                    ClickTrayIcon(pid, window, args[1] == "TrayRecover");
                }
                else
                {
                    RequireForeground(pid, window);
                    WriteReceipt(new { pid, handle });
                }
                return 0;
            }
            if (args.Length >= 3 && args[1].StartsWith("Zoom", StringComparison.Ordinal))
            {
                long handle;
                if (!uint.TryParse(args[0], out pid) || pid == 0 || !long.TryParse(args[2], out handle) || handle <= 0)
                    throw new ArgumentException("Expected an owned application PID and a window handle.");
                DriveZoom(pid, new IntPtr(handle), args);
                return 0;
            }
            if ((args.Length != 3 && args.Length != 4) || !uint.TryParse(args[0], out pid) || pid == 0)
                throw new ArgumentException("Expected an owned application PID and a dialog action.");
            string action = args[1];
            bool save = action == "Save" || action == "Replace";
            if ((action != "Open" && action != "OpenForSave" && action != "Folder" && !save && action != "Cancel") ||
                (action == "Cancel" ? args[2].Length != 0 : !Path.IsPathRooted(args[2])) ||
                (action == "Folder" && !Directory.Exists(args[2])) ||
                (action == "Replace" && !File.Exists(args[2])) ||
                (args.Length == 4 && (!save || args[3].Length == 0 || Path.GetFileName(args[3]) != args[3])))
                throw new ArgumentException("Expected Open, OpenForSave, Folder, Save, Replace, or Cancel with the corresponding fixture path.");

            Drive(pid, args[1], args[2], args.Length == 4 ? args[3] : null);
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }

    private static void DriveGlobalSend()
    {
        const uint modifiers = 0x0002 | 0x0004 | 0x4000;
        const ushort f9 = 0x78, f10 = 0x79;
        const int occupied = 1, reclaimed = 2;
        using (var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true })
        using (var peer = new Form { Text = "Serial Workbench global send peer", Width = 360, Height = 130 })
        {
            var serializer = new JavaScriptSerializer();
            Action<object> reply = fields => output.WriteLine(serializer.Serialize(fields));
            var window = peer.Handle;
            if (!RegisterHotKey(window, occupied, modifiers, f10))
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "Cannot reserve the conflict test shortcut.");
            bool ownsReclaimed = false;
            var input = new Thread(() =>
            {
                string command;
                while ((command = Console.ReadLine()) != null)
                {
                    var request = command;
                    peer.Invoke(new MethodInvoker(() =>
                    {
                        try
                        {
                            switch (request)
                            {
                                case "focus":
                                    peer.Show();
                                    peer.Activate();
                                    break;
                                case "foreground":
                                    break;
                                case "press":
                                    PressGlobalSend(window, f9, repeating: true);
                                    break;
                                case "press-workbench":
                                    uint workbenchPid;
                                    var workbenchWindow = GetForegroundWindow();
                                    if (!uint.TryParse(Environment.GetEnvironmentVariable("STARTER_E2E_APP_PID"), out workbenchPid) ||
                                        workbenchPid == 0 || !BelongsTo(workbenchWindow, workbenchPid))
                                        throw new InvalidOperationException("The owned workbench is not in the foreground.");
                                    PressGlobalSend(workbenchWindow, f9, repeating: false);
                                    RequireGlobalSendForeground(workbenchWindow);
                                    reply(new { ok = true, foreground = true, foregroundPID = workbenchPid });
                                    return;
                                case "retained":
                                    if (RegisterHotKey(window, reclaimed, modifiers, f9))
                                    {
                                        UnregisterHotKey(window, reclaimed);
                                        throw new InvalidOperationException("The workbench did not retain the original system shortcut.");
                                    }
                                    const int hotkeyAlreadyRegistered = 1409;
                                    int conflict = Marshal.GetLastWin32Error();
                                    if (conflict != hotkeyAlreadyRegistered)
                                        throw new System.ComponentModel.Win32Exception(conflict, "Cannot verify the original shortcut.");
                                    break;
                                case "reclaim":
                                    ownsReclaimed = RegisterHotKey(window, reclaimed, modifiers, f9);
                                    if (!ownsReclaimed)
                                        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "Cannot acquire the released workbench shortcut.");
                                    break;
                                default:
                                    throw new ArgumentException("Unknown global send probe command.");
                            }
                            reply(new { ok = true, foreground = GetForegroundWindow() == window });
                        }
                        catch (Exception error)
                        {
                            reply(new { ok = false, error = error.Message });
                        }
                    }));
                }
                peer.BeginInvoke(new MethodInvoker(Application.ExitThread));
            }) { IsBackground = true };
            try
            {
                reply(new { ready = true, pid = Process.GetCurrentProcess().Id, canPost = true });
                input.Start();
                Application.Run();
            }
            finally
            {
                if (ownsReclaimed) UnregisterHotKey(window, reclaimed);
                UnregisterHotKey(window, occupied);
            }
        }
    }

    private static void PressGlobalSend(IntPtr window, ushort key, bool repeating)
    {
        const ushort control = 0x11, shift = 0x10;
        RequireGlobalSendForeground(window);
        try
        {
            SendKeys(new[] { Key(control, 0, 0), Key(shift, 0, 0), Key(key, 0, 0) });
            if (!repeating) return;
            // 重复键按下沿同一次物理按键周期发送，最后再释放主键和修饰键。
            for (int repeat = 0; repeat < 4; repeat++)
            {
                Thread.Sleep(200);
                RequireGlobalSendForeground(window);
                SendKeys(new[] { Key(key, 0, 0) });
            }
        }
        finally
        {
            SendKeys(new[] { Key(key, 0, KeyUp), Key(shift, 0, KeyUp), Key(control, 0, KeyUp) });
        }
    }

    private static void RequireGlobalSendForeground(IntPtr window)
    {
        if (GetForegroundWindow() != window)
            throw new InvalidOperationException("The expected global send window is not in the foreground.");
    }

    private static void WriteReceipt(object receipt)
    {
        using (var writer = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)))
            writer.WriteLine(new JavaScriptSerializer().Serialize(receipt));
    }

    private static void DriveAnsi(uint pid, string action)
    {
        const ushort up = 0x26, f2 = 0x71, control = 0x11, alt = 0x12;
        const uint extended = 1;
        // Keep all key releases in the same input batch as their modifiers.
        var keys = action == "AnsiUp"
            ? new[] { Key(up, 0, extended), Key(up, 0, extended | KeyUp) }
            : new[] {
                Key(f2, 0, 0), Key(f2, 0, KeyUp),
                Key(control, 0, 0), Key('A', 0, 0), Key('A', 0, KeyUp), Key(control, 0, KeyUp),
                Key(alt, 0, 0), Key('X', 0, 0), Key('X', 0, KeyUp), Key(alt, 0, KeyUp),
            };
        IntPtr window = GetForegroundWindow();
        if (!BelongsTo(window, pid) || !IsWindowVisible(window) || !IsWindowEnabled(window) ||
            WindowClass(window) == "#32770" || GetForegroundWindow() != window)
            throw new InvalidOperationException("The workbench must already be in the foreground.");
        SendKeys(keys);
        WriteReceipt(new { owner = pid, action });
    }

    private static AutomationElement ShellWindow(string name)
    {
        return AutomationElement.RootElement.FindFirst(TreeScope.Children,
            new PropertyCondition(AutomationElement.ClassNameProperty, name));
    }

    private static Condition TrayButton(string name)
    {
        return new AndCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
            new PropertyCondition(AutomationElement.NameProperty, name, PropertyConditionFlags.IgnoreCase),
            new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    }

    private static List<AutomationElement> TrayIcons(AutomationElement area, Condition product)
    {
        var icons = new List<AutomationElement>();
        foreach (AutomationElement icon in area.FindAll(TreeScope.Descendants, product)) icons.Add(icon);
        var overflow = ShellWindow("NotifyIconOverflowWindow");
        if (overflow != null && IsWindowVisible(new IntPtr(overflow.Current.NativeWindowHandle)))
            foreach (AutomationElement icon in overflow.FindAll(TreeScope.Descendants, product)) icons.Add(icon);
        return icons;
    }

    // Explorer can replace the icon or move it between the taskbar and overflow.
    // Retry only lookup and hit testing. Never retry a click.
    private static bool AimAtTrayButton(Func<AutomationElement> locate)
    {
        try
        {
            var button = locate();
            System.Windows.Point point;
            if (button == null || button.Current.IsOffscreen || !button.Current.IsEnabled ||
                !button.TryGetClickablePoint(out point)) return false;
            string name = button.Current.Name;
            var target = new Point((int)point.X, (int)point.Y);
            Cursor.Position = target;
            Thread.Sleep(120);
            return button.Equals(locate()) && button.Current.IsEnabled && !button.Current.IsOffscreen &&
                button.Current.Name == name &&
                button.Equals(AutomationElement.FromPoint(new System.Windows.Point(target.X, target.Y))) &&
                Cursor.Position == target;
        }
        catch (ElementNotAvailableException) { return false; }
        catch (COMException) { return false; }
    }

    private static void SendClick(bool right)
    {
        var clicks = new[] {
            new Input { Data = new InputData { Mouse = new MouseInput { Flags = right ? 8u : 2u } } },
            new Input { Data = new InputData { Mouse = new MouseInput { Flags = right ? 16u : 4u } } },
        };
        if (SendInput(2, clicks, Marshal.SizeOf(typeof(Input))) != 2)
            throw new InvalidOperationException("Windows did not accept the click.");
    }

    private static bool MatchesProcess(int pid, string binary)
    {
        try
        {
            using (var process = Process.GetProcessById(pid))
                return String.Equals(process.MainModule.FileName, binary, StringComparison.OrdinalIgnoreCase);
        }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
        catch (System.ComponentModel.Win32Exception) { return false; }
    }

    private static AutomationElement ToastText(AutomationElement banner, string name)
    {
        var matches = banner.FindAll(TreeScope.Descendants, new AndCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text),
            new PropertyCondition(AutomationElement.NameProperty, name),
            new PropertyCondition(AutomationElement.IsOffscreenProperty, false)));
        if (matches.Count != 1) return null;
        var text = matches[0];
        for (var node = text; node != null; node = TreeWalker.RawViewWalker.GetParent(node))
        {
            if (node.Equals(banner)) return text;
            if (node.Current.ControlType == ControlType.Button) return null;
        }
        return null;
    }

    private static bool ToastHit(AutomationElement text, IntPtr shell, Point point)
    {
        var hit = WindowFromPoint(point);
        return Screen.FromPoint(point).Bounds.Contains(point) && (hit == shell || IsChild(shell, hit)) &&
            text.Equals(AutomationElement.FromPoint(new System.Windows.Point(point.X, point.Y)));
    }

    private static void ActivateToast(uint pid, IntPtr window, string message)
    {
        SetProcessDPIAware();
        const string title = "Serial Workbench E2E";
        string host = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),
            @"SystemApps\ShellExperienceHost_cw5n1h2txyewy\ShellExperienceHost.exe");
        var windows = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Window);
        var wait = Stopwatch.StartNew();
        bool observed = false, attempted = false, shellSeen = false;
        while (!attempted && wait.Elapsed.TotalSeconds < 9)
        {
            if (!BelongsTo(window, pid) || IsWindowVisible(window))
                throw new InvalidOperationException("The original hidden workbench is no longer available.");
            foreach (AutomationElement banner in AutomationElement.RootElement.FindAll(TreeScope.Children, windows))
            {
                try
                {
                    // Restrict both text matches to one transient toast, never the notification center.
                    if (!(banner.Current.AutomationId ?? "").Contains("ToastView")) continue;
                    var shell = new IntPtr(banner.Current.NativeWindowHandle);
                    int owner = banner.Current.ProcessId;
                    if (WindowClass(shell) != "Windows.UI.Core.CoreWindow" || !IsWindowVisible(shell) ||
                        !BelongsTo(shell, (uint)owner) || !MatchesProcess(owner, host) ||
                        banner.Current.IsOffscreen || !banner.Current.IsEnabled) continue;
                    shellSeen = true;
                    var body = ToastText(banner, message);
                    if (body == null || ToastText(banner, title) == null) continue;
                    observed = true;
                    var bounds = body.Current.BoundingRectangle;
                    if (bounds.IsEmpty) continue;
                    var point = new Point((int)(bounds.Left + bounds.Width / 2), (int)(bounds.Top + bounds.Height / 2));
                    if (!ToastHit(body, shell, point)) continue;
                    object pattern;
                    bool invoke = banner.TryGetCurrentPattern(InvokePattern.Pattern, out pattern);
                    if (!invoke)
                    {
                        Cursor.Position = point;
                        Thread.Sleep(100);
                    }
                    // Hover can change the target. Never click an action button or a replacement toast.
                    if (!body.Equals(ToastText(banner, message)) || ToastText(banner, title) == null ||
                        !BelongsTo(shell, (uint)owner) || !IsWindowVisible(shell) ||
                        !BelongsTo(window, pid) || IsWindowVisible(window) || !ToastHit(body, shell, point) ||
                        (!invoke && Cursor.Position != point) || wait.Elapsed.TotalSeconds >= 9) continue;
                    attempted = true;
                    if (invoke) ((InvokePattern)pattern).Invoke();
                    else SendClick(false);
                    WriteReceipt(new { status = "activated", method = invoke ? "invoke" : "click" });
                    return;
                }
                catch (ElementNotAvailableException) { if (attempted) break; }
                catch (InvalidOperationException) { if (attempted) break; }
                catch (COMException) { if (attempted) break; }
            }
            Thread.Sleep(100);
        }
        WriteReceipt(new { status = observed ? "not-actionable" : "not-observed", shellSeen });
    }

    private static void ClickWhileHidden(uint pid, IntPtr window, bool right)
    {
        if (!BelongsTo(window, pid) || IsWindowVisible(window))
            throw new InvalidOperationException("The original hidden workbench is no longer available.");
        SendClick(right);
    }

    private static string ClickRecoveryMenu(uint pid, IntPtr window)
    {
        const string action = "Move main window to primary display";
        var menu = new AndCondition(
            new PropertyCondition(AutomationElement.ProcessIdProperty, (int)pid),
            new PropertyCondition(AutomationElement.ClassNameProperty, "#32768"));
        var item = new AndCondition(
            new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem),
            new PropertyCondition(AutomationElement.NameProperty, action));
        var wait = Stopwatch.StartNew();
        while (wait.Elapsed.TotalSeconds < 5)
        {
            if (AimAtTrayButton(() =>
            {
                var popup = AutomationElement.RootElement.FindFirst(TreeScope.Children, menu);
                return popup == null ? null : popup.FindFirst(TreeScope.Descendants, item);
            }))
            {
                ClickWhileHidden(pid, window, false);
                return action;
            }
            Thread.Sleep(100);
        }
        throw new InvalidOperationException("Missing recovery action in the workbench tray menu.");
    }

    private static void ClickTrayIcon(uint pid, IntPtr window, bool recover)
    {
        SetProcessDPIAware();
        var config = File.ReadAllText(Path.Combine("src-tauri", "tauri.e2e.conf.json"));
        var product = (string)new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(config)["productName"];
        if (String.IsNullOrWhiteSpace(product)) throw new InvalidOperationException("Missing E2E product name.");
        var notifyArea = new PropertyCondition(AutomationElement.ClassNameProperty, "TrayNotifyWnd");
        var productButton = TrayButton(product);
        var chevron = new OrCondition(TrayButton("Show hidden icons"), TrayButton("Notification Chevron"));
        bool expanded = false, iconSeen = false, chevronSeen = false;
        int duplicate = 0;
        var wait = Stopwatch.StartNew();
        while (wait.Elapsed.TotalSeconds < 6)
        {
            bool expand = false;
            string name = null;
            if (AimAtTrayButton(() =>
            {
                var bar = ShellWindow("Shell_TrayWnd");
                if (bar == null) return null;
                var area = bar.FindFirst(TreeScope.Descendants, notifyArea) ?? bar;
                var icons = TrayIcons(area, productButton);
                if (icons.Count > 0)
                {
                    iconSeen = true;
                    // A prior E2E process may leave a stale icon until Explorer sees a hover.
                    // Cycle over duplicates without clicking until exactly one remains.
                    if (icons.Count > 1)
                    {
                        System.Windows.Point point;
                        if (icons[duplicate++ % icons.Count].TryGetClickablePoint(out point))
                            Cursor.Position = new Point((int)point.X, (int)point.Y);
                        return null;
                    }
                    name = icons[0].Current.Name;
                    return icons[0];
                }
                if (expanded) return null;
                var more = area.FindFirst(TreeScope.Descendants, chevron);
                expand = more != null;
                chevronSeen |= expand;
                return more;
            }))
            {
                ClickWhileHidden(pid, window, !expand && recover);
                if (expand)
                {
                    expanded = true;
                    Thread.Sleep(100);
                    continue;
                }
                if (recover)
                    WriteReceipt(new { name, expanded, action = ClickRecoveryMenu(pid, window) });
                else
                    WriteReceipt(new { name, expanded });
                return;
            }
            Thread.Sleep(100);
        }
        throw new InvalidOperationException(String.Format(
            "No stable hit for {0}. iconSeen={1}, chevronSeen={2}, expanded={3}, duplicateHovers={4}.",
            product, iconSeen, chevronSeen, expanded, duplicate));
    }

    private static void RequireForeground(uint pid, IntPtr window)
    {
        var observation = Stopwatch.StartNew();
        while (GetForegroundWindow() != window && observation.Elapsed.TotalSeconds < 8)
            Thread.Sleep(50);
        if (!BelongsTo(window, pid) || GetForegroundWindow() != window)
            throw new InvalidOperationException("The expected application window is not in the foreground.");
    }

    // WebView2 can expose controls from a renderer process. Check ancestry rather than
    // matching its PID against the owner of the top-level Tauri window.
    private static bool InsideWindow(AutomationElement element, AutomationElement root)
    {
        for (var current = element; current != null; current = TreeWalker.RawViewWalker.GetParent(current))
            if (root.Equals(current)) return true;
        return false;
    }

    private static void ReadFocus(uint pid, IntPtr window, string expected)
    {
        var root = AutomationElement.FromHandle(window);
        var timer = Stopwatch.StartNew();
        string reason = "No focused control in the owned window";
        do
        {
            if (GetForegroundWindow() != window || !BelongsTo(window, pid))
                throw new InvalidOperationException("Workbench lost foreground while observing focus.");
            try
            {
                var focused = AutomationElement.FocusedElement;
                if (focused != null && InsideWindow(focused, root))
                {
                    var info = focused.Current;
                    var role = info.ControlType.ProgrammaticName;
                    var name = info.Name;
                    var hasFocus = info.HasKeyboardFocus;
                    if (hasFocus && name == expected && GetForegroundWindow() == window)
                    {
                        if (expected == "Frame cursor" && info.ControlType == ControlType.Slider)
                        {
                            object pattern;
                            double? index = focused.TryGetCurrentPattern(RangeValuePattern.Pattern, out pattern)
                                ? (double?)((RangeValuePattern)pattern).Current.Value : null;
                            string text = focused.TryGetCurrentPattern(ValuePattern.Pattern, out pattern)
                                ? ((ValuePattern)pattern).Current.Value : null;
                            WriteReceipt(new { pid, handle = window.ToInt64(), name, role, hasFocus, index, text });
                            return;
                        }
                        WriteReceipt(new { pid, handle = window.ToInt64(), name, role, hasFocus });
                        return;
                    }
                    reason = String.Format("Control {0}, keyboard focus {1}, name matches {2}", role, hasFocus, name == expected);
                }
            }
            catch (ElementNotAvailableException)
            {
                reason = "Focused control disappeared during observation";
            }
            Thread.Sleep(80);
        } while (timer.Elapsed.TotalSeconds < 5);
        throw new InvalidOperationException("Expected UI Automation focus on " + expected + ". " + reason);
    }

    private static void ReadPluginWindows(uint pid, string title, int count)
    {
        var foreground = GetForegroundWindow();
        if (!BelongsTo(foreground, pid) || !IsWindowVisible(foreground) || !IsWindowEnabled(foreground))
            throw new InvalidOperationException("The workbench is not in the foreground.");

        var timer = Stopwatch.StartNew();
        var windows = new List<string>();
        int accessible;
        do
        {
            windows.Clear();
            accessible = 0;
            // A null parent enumerates top-level windows, excluding embedded WebView2 controls.
            var matches = new List<IntPtr>();
            EnumChildWindows(IntPtr.Zero, (handle, extra) => {
                if (BelongsTo(handle, pid) && IsWindowVisible(handle) && WindowCaption(handle) == title)
                    matches.Add(handle);
                return true;
            }, IntPtr.Zero);
            if (matches.Contains(foreground) || GetForegroundWindow() != foreground)
                throw new InvalidOperationException("The plugin title update changed foreground focus.");
            foreach (var handle in matches)
            {
                windows.Add(handle.ToInt64().ToString());
                try
                {
                    var info = AutomationElement.FromHandle(handle).Current;
                    if (!info.IsOffscreen && info.Name == title) accessible++;
                }
                catch (ElementNotAvailableException)
                {
                    // The window closed during the snapshot. Enumerate the remaining windows again.
                }
            }
            if (GetForegroundWindow() != foreground || !BelongsTo(foreground, pid))
                throw new InvalidOperationException("The workbench lost foreground focus.");
            if (windows.Count == count && accessible == count)
            {
                windows.Sort(StringComparer.Ordinal);
                WriteReceipt(new { owner = foreground.ToInt64().ToString(), windows, title, accessible });
                return;
            }
            Thread.Sleep(80);
        } while (timer.Elapsed.TotalSeconds < 8);
        throw new InvalidOperationException(String.Format(
            "Expected {0} windows titled {1}, observed {2} captions and {3} accessible names.",
            count, title, windows.Count, accessible));
    }

    private static void DriveZoom(uint pid, IntPtr window, string[] args)
    {
        RequireForeground(pid, window);

        if (args[1] == "ZoomCapture" && args.Length == 4 && Path.IsPathRooted(args[3]))
        {
            SetProcessDPIAware();
            WindowRect rect;
            if (!GetWindowRect(window, out rect))
                throw new InvalidOperationException("Cannot capture the foreground window bounds.");
            using (var image = new Bitmap(rect.Right - rect.Left, rect.Bottom - rect.Top))
            using (var graphics = Graphics.FromImage(image))
            {
                graphics.CopyFromScreen(rect.Left, rect.Top, 0, 0, image.Size);
                image.Save(args[3], ImageFormat.Png);
            }
            return;
        }

        if (args.Length != 3)
            throw new ArgumentException("Expected a zoom or focus action.");

        const ushort control = 0x11, shift = 0x10, f4 = 0x73, f6 = 0x75;
        if (args[1] == "ZoomIn" || args[1] == "ZoomReset")
        {
            ushort key = args[1] == "ZoomIn" ? (ushort)0xBB : (ushort)'0';
            SendKeys(new[] { Key(control, 0, 0), Key(key, 0, 0), Key(key, 0, KeyUp), Key(control, 0, KeyUp) });
            return;
        }

        if (Environment.GetEnvironmentVariable("STARTER_E2E_PHASE") != "fresh" ||
            Environment.GetEnvironmentVariable("STARTER_E2E_VIRTUAL_ONLY") != "1" ||
            Environment.GetEnvironmentVariable("STARTER_E2E_APP_PID") != args[0])
            throw new InvalidOperationException("Expected the owned virtual workbench.");
        switch (args[1])
        {
            case "ZoomHome":
            case "ZoomEnd":
            case "ZoomArrowLeft":
            case "ZoomArrowRight":
                if (Environment.GetEnvironmentVariable("RUNNER_ENVIRONMENT") != "github-hosted")
                    throw new InvalidOperationException("Expected an isolated desktop.");
                var cursorKey = args[1] == "ZoomHome" ? Keys.Home : args[1] == "ZoomEnd" ? Keys.End :
                    args[1] == "ZoomArrowLeft" ? Keys.Left : Keys.Right;
                const uint extended = 1;
                SendKeys(new[] { Key((ushort)cursorKey, 0, extended), Key((ushort)cursorKey, 0, extended | KeyUp) });
                break;
            case "ZoomDevice":
                SendKeys(new[] { Key(f4, 0, 0), Key(f4, 0, KeyUp) });
                break;
            case "ZoomDraft":
                SendKeys(new[] { Key(f6, 0, 0), Key(f6, 0, KeyUp) });
                break;
            case "ZoomReceive":
                SendKeys(new[] { Key(shift, 0, 0), Key(f6, 0, 0), Key(f6, 0, KeyUp), Key(shift, 0, KeyUp) });
                break;
            case "ZoomSearch":
                SendKeys(new[] { Key(control, 0, 0), Key(shift, 0, 0), Key('F', 0, 0),
                    Key('F', 0, KeyUp), Key(shift, 0, KeyUp), Key(control, 0, KeyUp) });
                break;
            default:
                throw new ArgumentException("Unknown workbench focus action.");
        }
    }

    private static void Drive(uint pid, string action, string path, string suggestedFileName)
    {
        bool save = action == "Save" || action == "Replace";
        bool chained = action == "Folder" || action == "OpenForSave";
        var observation = Stopwatch.StartNew();
        Console.Error.WriteLine("Waiting for the owned native " + action + " dialog");
        IntPtr owner = IntPtr.Zero;
        IntPtr dialog = IntPtr.Zero;
        while (observation.Elapsed.TotalSeconds < 15)
        {
            IntPtr foreground = GetForegroundWindow();
            if (BelongsTo(foreground, pid) && WindowClass(foreground) == "#32770")
            {
                owner = GetWindow(foreground, OwnerWindow);
                if (BelongsTo(owner, pid))
                {
                    dialog = foreground;
                    break;
                }
            }
            Thread.Sleep(50);
        }
        if (dialog == IntPtr.Zero)
            throw new InvalidOperationException("No foreground " + action + " file dialog owned by application " + pid);
        Console.Error.WriteLine("Found owned native " + action + " dialog");

        bool replaceConfirmed = false;
        if (action == "Cancel")
            PressKey(0x1B);
        else if (action == "Folder")
            NavigateAndSelectFolder(dialog, owner, pid, path);
        else
            EnterAndConfirm(dialog, owner, pid, action, path, save, suggestedFileName);

        observation.Restart();
        while (observation.Elapsed.TotalSeconds < 8)
        {
            IntPtr foreground = GetForegroundWindow();
            if (action == "Replace" && !replaceConfirmed && foreground != dialog)
                replaceConfirmed = ConfirmOverwrite(foreground, dialog, owner, pid);
            bool returnedFocus = foreground == owner;
            bool openedNext = chained && foreground != dialog && BelongsTo(foreground, pid) &&
                WindowClass(foreground) == "#32770" && GetWindow(foreground, OwnerWindow) == owner;
            if (!IsWindowVisible(dialog) && (returnedFocus || openedNext))
            {
                if (action == "Replace" && !replaceConfirmed)
                    throw new InvalidOperationException("The owned overwrite confirmation was not observed.");
                WriteReceipt(new {
                    action, applicationPid = pid, dialog = dialog.ToInt64(), owner = owner.ToInt64(), path,
                    input = action == "Folder" ? "address-bar" : "keyboard",
                    confirmation = action == "Folder" ? "select-folder" : (action == "Cancel" ? "escape" : (save ? "enter" : "open-button")),
                    returnedFocus, openedNext, replaceConfirmed,
                });
                return;
            }
            Thread.Sleep(50);
        }
        IntPtr lastForeground = GetForegroundWindow();
        throw new InvalidOperationException(string.Format(
            "The {0} dialog did not close with expected focus. dialogVisible={1}; ownerForeground={2}; dialogForeground={3}; foregroundClass={4}; caption={5}; ownerPidMatches={6}",
            action, IsWindowVisible(dialog), lastForeground == owner, lastForeground == dialog,
            WindowClass(lastForeground), WindowCaption(lastForeground), BelongsTo(GetWindow(lastForeground, OwnerWindow), pid)));
    }

    private static void PressKey(ushort key)
    {
        SendKeys(new[] { Key(key, 0, 0), Key(key, 0, KeyUp) });
    }

    private static bool ClickDialogButton(IntPtr dialog, uint pid, int buttonId)
    {
        const uint click = 0x00F5;
        IntPtr button = GetDlgItem(dialog, buttonId);
        return BelongsTo(button, pid) && WindowClass(button) == "Button" &&
            IsWindowEnabled(button) && GetForegroundWindow() == dialog &&
            PostMessage(button, click, IntPtr.Zero, IntPtr.Zero);
    }

    private static string WindowCaption(IntPtr window)
    {
        var text = new StringBuilder(128);
        return GetWindowText(window, text, text.Capacity) == 0 ? "" : text.ToString();
    }

    private static bool ConfirmOverwrite(IntPtr prompt, IntPtr dialog, IntPtr owner, uint pid)
    {
        if (!IsWindowVisible(dialog) || !BelongsTo(dialog, pid) || WindowClass(prompt) != "#32770" ||
            !string.Equals(WindowCaption(prompt), "Confirm Save As", StringComparison.OrdinalIgnoreCase))
            return false;

        // Windows can parent the secondary task dialog to the picker or directly to its app window.
        IntPtr promptOwner = GetWindow(prompt, OwnerWindow);
        if (promptOwner != dialog && (promptOwner != owner || !BelongsTo(prompt, pid)))
            return false;

        try
        {
            var choices = AutomationElement.FromHandle(prompt).FindAll(TreeScope.Descendants,
                new AndCondition(
                    new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button),
                    new OrCondition(
                        new PropertyCondition(AutomationElement.NameProperty, "Yes", PropertyConditionFlags.IgnoreCase),
                        new PropertyCondition(AutomationElement.NameProperty, "&Yes", PropertyConditionFlags.IgnoreCase),
                        new PropertyCondition(AutomationElement.NameProperty, "Replace", PropertyConditionFlags.IgnoreCase))));
            foreach (AutomationElement choice in choices)
            {
                object invoke;
                if (GetForegroundWindow() == prompt && choice.Current.IsEnabled && !choice.Current.IsOffscreen &&
                    choice.TryGetCurrentPattern(InvokePattern.Pattern, out invoke))
                {
                    ((InvokePattern)invoke).Invoke();
                    Console.Error.WriteLine("Invoked native overwrite confirmation");
                    return true;
                }
            }
        }
        catch (ElementNotAvailableException)
        {
            return false;
        }

        // The classic confirmation exposes a normal Win32 button under IDYES.
        uint promptPid;
        GetWindowThreadProcessId(prompt, out promptPid);
        return promptPid != 0 && ClickDialogButton(prompt, promptPid, YesButtonId);
    }

    private static bool IsAddressEdit(IntPtr dialog, IntPtr edit, uint pid)
    {
        return BelongsTo(edit, pid) && IsChild(dialog, edit) &&
            WindowClass(edit) == "Edit" && !IsFileNameEdit(dialog, edit, pid);
    }

    private static IntPtr FocusFolderAddress(IntPtr dialog, IntPtr owner, uint pid)
    {
        if (GetForegroundWindow() != dialog || GetWindow(dialog, OwnerWindow) != owner)
            throw new InvalidOperationException("The owned folder dialog lost foreground focus.");
        const ushort alt = 0x12;
        SendKeys(new[] { Key(alt, 0, 0), Key('D', 0, 0), Key('D', 0, KeyUp), Key(alt, 0, KeyUp) });
        var wait = Stopwatch.StartNew();
        while (wait.Elapsed.TotalSeconds < 3 && GetForegroundWindow() == dialog)
        {
            IntPtr edit = FocusedControl(dialog);
            if (IsAddressEdit(dialog, edit, pid)) return edit;
            Thread.Sleep(50);
        }
        throw new InvalidOperationException("The native folder address did not receive focus. Controls: " +
            NativeInputControls(dialog, pid));
    }

    private static void NavigateAndSelectFolder(IntPtr dialog, IntPtr owner, uint pid, string path)
    {
        IntPtr address = FocusFolderAddress(dialog, owner, pid);
        if (!SameFolderAddress(ReadFileName(address, 32768), path))
        {
            SendKeys(ReplaceTextKeys(path));
            var entry = Stopwatch.StartNew();
            bool received = false;
            while (entry.Elapsed.TotalSeconds < 3 && GetWindow(dialog, OwnerWindow) == owner)
            {
                address = FocusedControl(dialog);
                if (!IsAddressEdit(dialog, address, pid)) break;
                if (SameFolderAddress(ReadFileName(address, 32768), path))
                {
                    received = true;
                    break;
                }
                Thread.Sleep(50);
            }
            if (!received)
                throw new InvalidOperationException("The native folder address did not receive the typed path.");
            PressKey(0x0D);

            var navigation = Stopwatch.StartNew();
            while (navigation.Elapsed.TotalSeconds < 4 &&
                IsAddressEdit(dialog, FocusedControl(dialog), pid))
                Thread.Sleep(50);
            if (IsAddressEdit(dialog, FocusedControl(dialog), pid))
                throw new InvalidOperationException("The folder dialog did not leave address entry after navigation.");
            address = FocusFolderAddress(dialog, owner, pid);
        }
        if (!SameFolderAddress(ReadFileName(address, 32768), path))
            throw new InvalidOperationException("The native picker did not navigate to the selected folder.");
        Console.Error.WriteLine("Verified native folder address after navigation");

        // Leave address editing so IDOK selects the current folder instead of committing address text.
        PressKey(0x1B);
        var focus = Stopwatch.StartNew();
        while (focus.Elapsed.TotalSeconds < 2 && IsAddressEdit(dialog, FocusedControl(dialog), pid))
            Thread.Sleep(50);
        if (IsAddressEdit(dialog, FocusedControl(dialog), pid) ||
            GetWindow(dialog, OwnerWindow) != owner || !ClickDialogButton(dialog, pid, ConfirmButtonId))
            throw new InvalidOperationException("The owned folder dialog did not accept its Select Folder button.");
    }

    private static bool SameFolderAddress(string actual, string path)
    {
        return string.Equals(actual.TrimEnd(Path.DirectorySeparatorChar),
            path.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase);
    }

    private static void EnterAndConfirm(IntPtr dialog, IntPtr owner, uint pid, string action, string path, bool save, string suggestedFileName)
    {
        var observation = Stopwatch.StartNew();
        IntPtr edit = IntPtr.Zero;
        IntPtr button = IntPtr.Zero;
        // The shell can replace the filename edit during initialization. Observe the
        // same controls twice before sending input, without activating another window.
        bool stable = false;
        while (observation.Elapsed.TotalSeconds < 5)
        {
            if (!BelongsTo(dialog, pid) || !BelongsTo(owner, pid) || GetWindow(dialog, OwnerWindow) != owner)
                throw new InvalidOperationException("The " + action + " dialog changed ownership.");
            IntPtr foreground = GetForegroundWindow();
            if (foreground != IntPtr.Zero && foreground != dialog && foreground != owner)
                throw new InvalidOperationException("Another window took focus before " + action + ".");
            IntPtr currentEdit = FileNameEdit(dialog, pid, save, suggestedFileName);
            IntPtr currentButton = GetDlgItem(dialog, ConfirmButtonId);
            bool ready = foreground == dialog && GetForegroundWindow() == dialog &&
                BelongsTo(currentEdit, pid) && IsChild(dialog, currentEdit) && IsWindowEnabled(currentEdit) &&
                BelongsTo(currentButton, pid) && WindowClass(currentButton) == "Button";
            if (ready && currentEdit == edit && currentButton == button)
            {
                stable = true;
                break;
            }
            edit = ready ? currentEdit : IntPtr.Zero;
            button = ready ? currentButton : IntPtr.Zero;
            Thread.Sleep(50);
        }
        if (!stable)
            throw new InvalidOperationException("The owned " + action + " dialog did not settle. Native inputs: " + NativeInputControls(dialog, pid));

        if (GetForegroundWindow() != dialog || GetWindow(dialog, OwnerWindow) != owner || !BelongsTo(edit, pid))
            throw new InvalidOperationException("The owned " + action + " dialog lost foreground focus before entering the path.");
        edit = EnterPath(dialog, owner, edit, pid, path);
        if (!HasFocus(dialog, edit) || GetDlgItem(dialog, ConfirmButtonId) != button || !IsWindowEnabled(button))
            throw new InvalidOperationException("The owned " + action + " dialog lost focus or its confirmation button became unavailable.");
        Console.Error.WriteLine("Verified " + action + " filename");
        if (save)
        {
            PressKey(0x0D);
            Console.Error.WriteLine("Queued " + action + " confirmation");
        }
        else
        {
            // The filename autocomplete can consume Return. Activate this dialog's Open button directly.
            if (GetWindow(dialog, OwnerWindow) != owner || !ClickDialogButton(dialog, pid, ConfirmButtonId))
                throw new InvalidOperationException("The owned file dialog did not accept its Open button.");
            Console.Error.WriteLine("Queued native Open button");
        }
    }

    private static bool BelongsTo(IntPtr window, uint applicationPid)
    {
        uint pid;
        return window != IntPtr.Zero && GetWindowThreadProcessId(window, out pid) != 0 && pid == applicationPid;
    }

    private static string WindowClass(IntPtr window)
    {
        var name = new StringBuilder(64);
        return GetClassName(window, name, name.Capacity) == 0 ? "" : name.ToString();
    }

    private static bool IsFileNameEdit(IntPtr dialog, IntPtr edit, uint applicationPid)
    {
        const int fileNameComboId = 1148;
        const int fileNameEditId = 1152;
        if (!BelongsTo(edit, applicationPid) || !IsChild(dialog, edit) || WindowClass(edit) != "Edit")
            return false;
        for (IntPtr control = edit; control != dialog && control != IntPtr.Zero; control = GetParent(control))
        {
            int id = GetDlgCtrlID(control);
            if (id == fileNameComboId || id == fileNameEditId) return true;
        }
        return false;
    }

    private static IntPtr FileNameEdit(IntPtr dialog, uint applicationPid, bool save, string suggestedFileName)
    {
        // 文件对话框可能保留多个同一 ID 的控件，优先使用已获焦的文件名框。
        IntPtr focused = FocusedControl(dialog);
        if (IsFileNameEdit(dialog, focused, applicationPid)) return focused;
        IntPtr result = IntPtr.Zero;
        IntPtr suggestedName = IntPtr.Zero;
        int suggestedNames = 0;
        EnumChildWindows(dialog, (child, extra) => {
            if (!BelongsTo(child, applicationPid) || WindowClass(child) != "Edit") return true;
            if (IsFileNameEdit(dialog, child, applicationPid))
            {
                result = child;
                return false;
            }
            if (save && MatchesSuggestedFileName(ReadFileName(child, 256), suggestedFileName))
            {
                suggestedName = child;
                suggestedNames++;
            }
            return true;
        }, IntPtr.Zero);
        if (result != IntPtr.Zero) return result;
        return suggestedNames == 1 ? suggestedName : IntPtr.Zero;
    }

    private static bool MatchesSuggestedFileName(string actual, string expected)
    {
        if (expected == null)
            return Regex.IsMatch(actual, @"\A[0-9]{8}T[0-9]{6}Z_.+_[0-9a-f]{12}(\.swb)?\z");
        return string.Equals(actual, expected, StringComparison.OrdinalIgnoreCase) ||
            string.Equals(actual, Path.GetFileNameWithoutExtension(expected), StringComparison.OrdinalIgnoreCase);
    }

    private static string NativeInputControls(IntPtr dialog, uint applicationPid)
    {
        var inputs = new List<string>();
        EnumChildWindows(dialog, (child, extra) => {
            if (BelongsTo(child, applicationPid))
            {
                string name = WindowClass(child);
                if (name.IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0 ||
                    name.IndexOf("combo", StringComparison.OrdinalIgnoreCase) >= 0)
                    inputs.Add(name + "/" + GetDlgCtrlID(child) + "/" + GetDlgCtrlID(GetParent(child)));
            }
            return inputs.Count < 16;
        }, IntPtr.Zero);
        return string.Join(" | ", inputs);
    }

    private static string ReadFileName(IntPtr edit, int capacity)
    {
        const uint abortIfHung = 2;
        const uint getText = 0x000D;
        UIntPtr result;
        var actual = new StringBuilder(capacity);
        return ReadText(edit, getText, new UIntPtr((uint)capacity), actual, abortIfHung, 1000, out result) == IntPtr.Zero
            ? "" : actual.ToString();
    }

    private static IntPtr FocusedControl(IntPtr dialog)
    {
        uint pid;
        uint thread = GetWindowThreadProcessId(dialog, out pid);
        var info = new GuiThreadInfo { Size = (uint)Marshal.SizeOf(typeof(GuiThreadInfo)) };
        return GetForegroundWindow() == dialog && thread != 0 && GetGUIThreadInfo(thread, ref info)
            ? info.Focus : IntPtr.Zero;
    }

    private static bool HasFocus(IntPtr dialog, IntPtr edit)
    {
        IntPtr focus = FocusedControl(dialog);
        return focus == edit || (WindowClass(focus) == "ComboBox" && IsChild(dialog, focus) && IsChild(focus, edit));
    }

    private static Input Key(ushort key, ushort scanCode, uint flags)
    {
        const uint keyboard = 1;
        return new Input {
            Type = keyboard,
            Data = new InputData { Keyboard = new KeyboardInput { Key = key, ScanCode = scanCode, Flags = flags } },
        };
    }

    private static void SendKeys(Input[] inputs)
    {
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length)
            throw new InvalidOperationException("Windows did not accept all keyboard events.");
    }

    private static IntPtr FocusFileName(IntPtr dialog, IntPtr edit, uint applicationPid)
    {
        IntPtr initialFocus = FocusedControl(dialog);
        if (IsFileNameEdit(dialog, initialFocus, applicationPid)) return initialFocus;
        if (!HasFocus(dialog, edit))
        {
            if (GetForegroundWindow() != dialog)
                throw new InvalidOperationException("The owned dialog lost foreground focus before selecting its filename field.");
            const ushort alt = 0x12;
            // 英文系统文件对话框用 Alt+N 聚焦文件名控件。
            SendKeys(new[] { Key(alt, 0, 0), Key('N', 0, 0), Key('N', 0, KeyUp), Key(alt, 0, KeyUp) });
            var focus = Stopwatch.StartNew();
            while (!HasFocus(dialog, edit) && GetForegroundWindow() == dialog && focus.Elapsed.TotalSeconds < 2)
            {
                IntPtr focused = FocusedControl(dialog);
                if (IsFileNameEdit(dialog, focused, applicationPid))
                {
                    edit = focused;
                    break;
                }
                Thread.Sleep(50);
            }
        }
        if (!HasFocus(dialog, edit))
        {
            IntPtr focused = FocusedControl(dialog);
            throw new InvalidOperationException("The filename edit did not receive keyboard focus. Focus class=" +
                WindowClass(focused) + "; control ID=" + GetDlgCtrlID(focused));
        }
        return edit;
    }

    private static Input[] ReplaceTextKeys(string path)
    {
        const ushort control = 0x11;
        var inputs = new List<Input>(4 + path.Length * 2) {
            Key(control, 0, 0), Key('A', 0, 0), Key('A', 0, KeyUp), Key(control, 0, KeyUp),
        };
        foreach (char character in path)
        {
            inputs.Add(Key(0, character, Unicode));
            inputs.Add(Key(0, character, Unicode | KeyUp));
        }
        return inputs.ToArray();
    }

    private static IntPtr EnterPath(IntPtr dialog, IntPtr owner, IntPtr edit, uint applicationPid, string path)
    {
        var keystrokes = ReplaceTextKeys(path);
        for (int attempt = 1; attempt <= 3; attempt++)
        {
            if (GetForegroundWindow() != dialog || GetWindow(dialog, OwnerWindow) != owner)
                throw new InvalidOperationException("The owned dialog lost foreground focus before typing.");
            edit = FocusFileName(dialog, edit, applicationPid);
            if (GetForegroundWindow() != dialog || GetWindow(dialog, OwnerWindow) != owner)
                throw new InvalidOperationException("The owned dialog lost foreground focus before typing.");
            if (!BelongsTo(edit, applicationPid) || !IsChild(dialog, edit) || !HasFocus(dialog, edit))
            {
                if (attempt == 3)
                    throw new InvalidOperationException("The filename edit lost keyboard focus before typing.");
                // Explorer can replace the Edit as the dialog settles. Resolve focus again before sending any path.
                Console.Error.WriteLine("Filename edit focus changed before typing on attempt " + attempt);
                Thread.Sleep(50);
                continue;
            }
            SendKeys(keystrokes);

            var entry = Stopwatch.StartNew();
            int observedLength = 0;
            while (entry.Elapsed.TotalSeconds < 2 && GetForegroundWindow() == dialog &&
                GetWindow(dialog, OwnerWindow) == owner)
            {
                // Explorer can replace the focused Edit while processing input.
                IntPtr focused = FocusedControl(dialog);
                if (IsFileNameEdit(dialog, focused, applicationPid)) edit = focused;
                if (BelongsTo(edit, applicationPid) && IsChild(dialog, edit) && HasFocus(dialog, edit))
                {
                    string actual = ReadFileName(edit, path.Length + 2);
                    observedLength = actual.Length;
                    if (actual == path) return edit;
                }
                Thread.Sleep(50);
            }
            Console.Error.WriteLine("Filename readback mismatch on attempt " + attempt +
                "; observed length=" + observedLength + "; expected length=" + path.Length +
                "; focused class=" + WindowClass(FocusedControl(dialog)));
        }
        throw new InvalidOperationException("The owned dialog did not receive the typed filename.");
    }
}
