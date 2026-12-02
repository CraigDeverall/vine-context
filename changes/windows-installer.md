### An installer for Windows that needs no Node

Windows x64 gets the standalone bundle macOS and Linux have: in PowerShell, `irm https://github.com/vine-context/vine-context/releases/latest/download/install.ps1 | iex` downloads it, checks its sha256, unpacks it to `%LOCALAPPDATA%\vine-context`, adds its `bin` folder to the user PATH and runs `vine setup`. The bundle runs Node's own signed `node.exe` through a `vine.cmd` launcher. A vine installed this way names that command when a newer release is out, and `vine setup` names it when `vine` isn't on the PATH.
