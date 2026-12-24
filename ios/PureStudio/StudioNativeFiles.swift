import Foundation
import UIKit
import WebKit
import PhotosUI
import UniformTypeIdentifiers

/// A small, origin-bound bridge for operations a web file input cannot select
/// precisely on iOS. File bytes, never credentials or arbitrary download URLs,
/// cross this bridge. Uploads still use Studio's authenticated web workflow.
@MainActor final class StudioNativeFiles: NSObject, WKScriptMessageHandlerWithReply, UIImagePickerControllerDelegate, UINavigationControllerDelegate, PHPickerViewControllerDelegate, UIDocumentPickerDelegate {
    weak var webView: WKWebView?
    var isActive: () -> Bool = { false }
    private nonisolated static let maxFileBytes = 20 * 1024 * 1024
    private nonisolated static let maxBatchBytes = 32 * 1024 * 1024
    private nonisolated static let maxFiles = 20
    private var generation = 0
    private var pickReply: ((Any?, String?) -> Void)?
    private var saveReply: ((Any?, String?) -> Void)?
    private weak var pickerController: UIViewController?

    private struct PickedFile: Sendable {
        let name: String
        let mime: String
        let data: Data
        var response: [String: Any] { ["name": name, "mime": mime, "size": data.count, "base64": data.base64EncodedString()] }
    }
    private struct FileFailure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol == "https",
              message.frameInfo.securityOrigin.host == "www.moleculedept.com",
              [0, 443].contains(message.frameInfo.securityOrigin.port),
              let url = webView?.url, StudioWebSession.trusted(url), url.path == "/admin-studio.html",
              isActive(), UIApplication.shared.applicationState == .active,
              let body = message.body as? [String: Any] else {
            replyHandler(nil, "Open Studio to use files."); return
        }
        guard pickReply == nil, saveReply == nil else {
            replyHandler(nil, "Finish the current file action first."); return
        }
        switch body["type"] as? String {
        case "pick":
            guard let kind = body["kind"] as? String, ["camera", "photos", "files"].contains(kind) else {
                replyHandler(nil, "Choose Camera, Photos or Files."); return
            }
            openPicker(kind: kind, reply: replyHandler)
        case "save":
            guard let name = body["name"] as? String, let base64 = body["base64"] as? String,
                  !base64.isEmpty, base64.utf8.count <= ((Self.maxFileBytes + 2) / 3) * 4 else {
                replyHandler(nil, "Choose a non-empty file up to 20 MB."); return
            }
            save(name: name, base64: base64, reply: replyHandler)
        default: replyHandler(nil, "This file action is unavailable.")
        }
    }

    /// Navigation, sign-out and backgrounding must never deliver selected bytes
    /// to a different document or leave an unresolved JavaScript request.
    func invalidate() {
        generation += 1
        pickerController?.dismiss(animated: false); pickerController = nil
        let pick = pickReply; pickReply = nil; pick?([], nil)
        let save = saveReply; saveReply = nil; save?(nil, "Return to Studio to save this file.")
    }

    private func presenter() -> UIViewController? {
        guard isActive(), UIApplication.shared.applicationState == .active,
              var controller = webView?.window?.rootViewController else { return nil }
        while let presented = controller.presentedViewController { controller = presented }
        guard !controller.isBeingDismissed, !controller.isBeingPresented,
              !(controller is UIAlertController), !(controller is UIActivityViewController),
              !(controller is UIImagePickerController), !(controller is PHPickerViewController),
              !(controller is UIDocumentPickerViewController) else { return nil }
        return controller
    }

    private func openPicker(kind: String, reply: @escaping (Any?, String?) -> Void) {
        guard let presenter = presenter() else { reply(nil, "Close the current sheet and try again."); return }
        let controller: UIViewController
        switch kind {
        case "camera":
            guard UIImagePickerController.isSourceTypeAvailable(.camera) else { reply(nil, "A camera is not available on this device."); return }
            let camera = UIImagePickerController()
            camera.sourceType = .camera; camera.mediaTypes = [UTType.image.identifier]
            camera.cameraCaptureMode = .photo; camera.delegate = self
            controller = camera
        case "photos":
            var configuration = PHPickerConfiguration()
            configuration.filter = .images
            configuration.selectionLimit = Self.maxFiles
            configuration.preferredAssetRepresentationMode = .compatible
            let photos = PHPickerViewController(configuration: configuration); photos.delegate = self
            controller = photos
        default:
            let files = UIDocumentPickerViewController(forOpeningContentTypes: [.item], asCopy: true)
            files.allowsMultipleSelection = true; files.delegate = self
            controller = files
        }
        pickReply = reply; pickerController = controller
        // A full-screen picker has explicit Done/Cancel and cannot strand the
        // bridge's pending reply through an unobserved interactive dismissal.
        controller.modalPresentationStyle = .fullScreen
        presenter.present(controller, animated: true)
    }

    private func finishPick(_ files: [PickedFile] = [], error: String? = nil) {
        let reply = pickReply; pickReply = nil; pickerController = nil
        reply?(error == nil ? files.map(\.response) : nil, error)
    }
    private func dismissPicker(_ controller: UIViewController) {
        controller.dismiss(animated: true); pickerController = nil
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        guard pickerController === picker else { return }
        dismissPicker(picker); finishPick()
    }
    func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        guard pickerController === picker else { return }
        dismissPicker(picker)
        guard let image = info[.originalImage] as? UIImage else { finishPick(error: "The camera photo could not be read."); return }
        let ticket = generation
        let name = "Camera-" + UUID().uuidString.prefix(8) + ".jpg"
        // JPEG also makes HEIC captures readable by Studio's image models.
        Task {
            do {
                let file = try await Self.jpeg(image, name: name)
                guard ticket == generation, pickReply != nil else { return }
                finishPick([file])
            } catch {
                guard ticket == generation, pickReply != nil else { return }
                finishPick(error: error.localizedDescription)
            }
        }
    }
    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        guard pickerController === picker else { return }
        dismissPicker(picker)
        guard !results.isEmpty else { finishPick(); return }
        let ticket = generation
        Task {
            do {
                var files: [PickedFile] = [], total = 0
                // Sequential loading avoids decoding twenty full-size photos
                // together and keeps the bridge's working set bounded.
                for result in results {
                    guard ticket == generation, pickReply != nil else { return }
                    let file = try await Self.photo(result.itemProvider)
                    total += file.data.count
                    guard total <= Self.maxBatchBytes else { throw FileFailure(message: "Choose fewer photos at once (up to 32 MB total).") }
                    files.append(file)
                }
                guard ticket == generation, pickReply != nil else { return }
                finishPick(files)
            } catch {
                guard ticket == generation, pickReply != nil else { return }
                finishPick(error: error.localizedDescription)
            }
        }
    }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard pickerController === controller else { return }
        dismissPicker(controller); finishPick()
    }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard pickerController === controller else { return }
        dismissPicker(controller)
        guard urls.count <= Self.maxFiles else { finishPick(error: "Choose up to 20 files at once."); return }
        let ticket = generation
        Task {
            do {
                var files: [PickedFile] = [], total = 0
                for url in urls {
                    guard ticket == generation, pickReply != nil else { return }
                    let file = try await Self.document(url)
                    total += file.data.count
                    guard total <= Self.maxBatchBytes else { throw FileFailure(message: "Choose fewer files at once (up to 32 MB total).") }
                    files.append(file)
                }
                guard ticket == generation, pickReply != nil else { return }
                finishPick(files)
            } catch {
                guard ticket == generation, pickReply != nil else { return }
                finishPick(error: error.localizedDescription)
            }
        }
    }

    private nonisolated static func safeName(_ name: String) -> String {
        let clean = name.unicodeScalars.map { scalar -> String in
            CharacterSet.controlCharacters.contains(scalar) || scalar == "/" || scalar == "\\" ? "-" : String(scalar)
        }.joined().trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty || clean == "." || clean == ".." ? "PURE-document" : String(clean.prefix(240))
    }
    private static func jpeg(_ image: UIImage, name: String) async throws -> PickedFile {
        try await withCheckedThrowingContinuation { continuation in
            DispatchQueue.global(qos: .userInitiated).async {
                guard let data = image.jpegData(compressionQuality: 0.9), !data.isEmpty else {
                    continuation.resume(throwing: FileFailure(message: "The photo could not be prepared.")); return
                }
                guard data.count <= maxFileBytes else {
                    continuation.resume(throwing: FileFailure(message: "Choose a photo up to 20 MB.")); return
                }
                let base = (safeName(name) as NSString).deletingPathExtension
                continuation.resume(returning: PickedFile(name: base + ".jpg", mime: "image/jpeg", data: data))
            }
        }
    }
    private static func photo(_ provider: NSItemProvider) async throws -> PickedFile {
        let image: UIImage = try await withCheckedThrowingContinuation { continuation in
            guard provider.canLoadObject(ofClass: UIImage.self) else {
                continuation.resume(throwing: FileFailure(message: "This photo cannot be read. Choose a different image.")); return
            }
            provider.loadObject(ofClass: UIImage.self) { object, _ in
                guard let image = object as? UIImage else {
                    continuation.resume(throwing: FileFailure(message: "The photo could not be loaded. Download it from iCloud and try again.")); return
                }
                continuation.resume(returning: image)
            }
        }
        return try await jpeg(image, name: provider.suggestedName ?? "Photo-" + UUID().uuidString.prefix(8))
    }
    private static func document(_ url: URL) async throws -> PickedFile {
        try await Task.detached(priority: .userInitiated) {
            guard url.isFileURL else { throw FileFailure(message: "Choose a file from your device or Files.") }
            let accessed = url.startAccessingSecurityScopedResource()
            defer { if accessed { url.stopAccessingSecurityScopedResource() } }
            let attributes = try url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
            guard attributes.isRegularFile == true, let size = attributes.fileSize, size > 0, size <= maxFileBytes else {
                throw FileFailure(message: "Choose a non-empty file up to 20 MB.")
            }
            // File-provider metadata can become stale. Bound the actual read,
            // rather than allocating an entire file before checking its size.
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            var data = Data(); data.reserveCapacity(size)
            while let chunk = try handle.read(upToCount: min(65536, maxFileBytes + 1 - data.count)), !chunk.isEmpty {
                data.append(chunk)
                guard data.count <= maxFileBytes else { throw FileFailure(message: "Choose a file up to 20 MB.") }
            }
            guard !data.isEmpty else { throw FileFailure(message: "Choose a non-empty file.") }
            let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
            return PickedFile(name: safeName(url.lastPathComponent), mime: mime, data: data)
        }.value
    }

    private func save(name: String, base64: String, reply: @escaping (Any?, String?) -> Void) {
        guard presenter() != nil else { reply(nil, "Close the current sheet and try again."); return }
        saveReply = reply
        let ticket = generation
        Task {
            do {
                let url = try await Task.detached(priority: .userInitiated) {
                    guard let data = Data(base64Encoded: base64), !data.isEmpty, data.count <= Self.maxFileBytes else {
                        throw FileFailure(message: "The file data could not be read. Try downloading it again.")
                    }
                    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("PURE-" + UUID().uuidString, isDirectory: true)
                    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                    let url = directory.appendingPathComponent(Self.safeName(name))
                    do { try data.write(to: url, options: .atomic) }
                    catch { try? FileManager.default.removeItem(at: directory); throw error }
                    return url
                }.value
                guard ticket == generation, saveReply != nil, let presenter = presenter() else {
                    try? FileManager.default.removeItem(at: url.deletingLastPathComponent())
                    if ticket == generation { finishSave(error: "Return to Studio and try again.") }
                    return
                }
                let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
                if let popover = share.popoverPresentationController {
                    popover.sourceView = presenter.view
                    popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.maxY, width: 1, height: 1)
                }
                share.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: url.deletingLastPathComponent()) }
                presenter.present(share, animated: true) { [weak self] in
                    guard let self, ticket == self.generation else { return }
                    self.finishSave()
                }
            } catch {
                guard ticket == generation else { return }
                finishSave(error: "The file could not be saved. Try downloading it again.")
            }
        }
    }
    private func finishSave(error: String? = nil) {
        let reply = saveReply; saveReply = nil
        reply?(error == nil ? ["presented": true] : nil, error)
    }
}
