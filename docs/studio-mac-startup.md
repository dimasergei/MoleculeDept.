# Studio on this Mac

## Setup

1. Sign in to Studio as the owner. Open **Settings → Local models → On this Mac** and choose **Set up Ollama on this Mac**.
2. If you started a temporary Studio server in Terminal on port 11435, stop that session once. Leave other apps and services alone.
3. Expand `pure-studio-mac.zip`, open `PURE-Studio-Setup.command` and review the setup dialog. macOS opens a Terminal window for this step. No commands need to be pasted. The script is unsigned. If macOS refuses to open it, leave security settings enabled and request a Developer ID signed, notarized Mac installer.
4. Approve local network access for getpurelabs.com if asked. Wait for **Connected**. Close the setup window. Choose any installed verified model or download a model explicitly. Setup preserves the Ollama app and model store.

macOS 14 or newer is required. Setup uses the official Ollama application in Applications or the user's Applications folder. If absent, setup offers to install it from Ollama over HTTPS. Signature, developer identity and macOS execution checks must succeed before it is started. Installer approval, background item permission and local network permission are separate macOS and browser decisions.

## Verification and repair

- The user login service `com.getpurelabs.studio.ollama` runs `ollama serve` on `127.0.0.1:11435` with `OLLAMA_NO_CLOUD=1` and `OLLAMA_ORIGINS=https://getpurelabs.com`. A temporary Ollama process cannot prove automatic startup.
- The second user login item `com.getpurelabs.studio.ollama.health` uses a launchd socket on `127.0.0.1:11436` and runs a read-only check on demand. The only route is `GET /v1/status` with its browser preflight. It accepts the production web origin and exact loopback host. It reports only protocol version, service state and available disk bytes for the model volume. Neither service is bound to a public interface.
- The check verifies both login item paths, ownership and permissions, the expected service plist digest, the launch job's process and environment, the process's listening socket and the Ollama cloud setting. Studio independently checks Ollama's status and inventory. This protects against accidental misconfiguration. A local process with control of the user account could impersonate a loopback service.
- **Setup required** means the startup check could not be reached. **Ollama installed but stopped** means the checker found the Studio configuration without a running Ollama job. Review Login Items in System Settings if background items are disabled. **Incorrect port/configuration** means the expected configuration could not be verified. Retry after updating Ollama or rerun setup to restore a missing login item.
- The two login items are installed under `~/Library/LaunchAgents` with mode 600. Setup leaves foreign login items and conflicting processes in place. For a clean reinstall, use **Manage automatic startup → Download removal tool**. Expand `pure-studio-mac-remove.zip`, open `PURE-Studio-Remove.command` and confirm removal. The command removes only the matching Studio login items. Run Setup again to re-enable automatic startup.
- To verify on the target Mac, close the setup window, reopen Studio and confirm a verified local model still responds. After the next login, check the same conversation, model inventory and startup state again. A browser fixture or an installer download cannot establish that this happened on the device.
