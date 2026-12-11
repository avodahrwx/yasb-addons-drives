Drives is a widget for your [YASB](https://github.com/amnweb/yasb) 3 status bar. It shows how full your drives are and how healthy each disk is.

The bar shows how full C: is, or the drive you choose. The popup lists every physical disk with its health, and each of its volumes with a usage bar; click a volume to open it in Explorer. The icon takes the warning or critical color when a disk is too hot, wearing out or reported unhealthy by Windows, or when a volume is nearly full. The limits, the drive on the bar and how often it checks are settings in [Prefs](https://github.com/avodahrwx/yasb-addons-prefs), and NVMe drives use their own temperature limits.

For temperature, life, spare area, hours and data written, run LibreHardwareMonitor and turn on Options, Remote Web Server, Run. The widget finds every drive by itself. Without it, you still get space and Windows' health status.

What it runs: drives.ps1, with Windows PowerShell and -ExecutionPolicy Bypass for that run only, every 60 seconds and every 5 seconds while the popup is open. The script reads disks and volumes from Windows and needs no admin rights. The widget also reads LibreHardwareMonitor's web server at http://localhost:8085/data.json. It reads its settings from Prefs' settings file, if there is one. Nothing is sent anywhere, and it keeps no files of its own.
