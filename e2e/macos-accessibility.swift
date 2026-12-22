// SPDX-License-Identifier: Apache-2.0
import ApplicationServices
import Foundation

func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else {
        return nil
    }
    return value
}

func elements(_ element: AXUIElement, _ name: String) -> [AXUIElement] {
    attribute(element, name) as? [AXUIElement] ?? []
}

func relatedElement(_ element: AXUIElement, _ name: String) -> AXUIElement? {
    guard let value = attribute(element, name),
          CFGetTypeID(value) == AXUIElementGetTypeID() else { return nil }
    return unsafeBitCast(value, to: AXUIElement.self)
}

func focusedElement(_ app: AXUIElement) -> AXUIElement? {
    relatedElement(app, "AXFocusedUIElement")
}

func role(_ element: AXUIElement) -> String {
    attribute(element, "AXRole") as? String ?? ""
}
