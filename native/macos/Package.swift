// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "SueLrStudioMac",
    defaultLocalization: "zh-Hans",
    platforms: [
        .macOS(.v14),
    ],
    products: [
        .library(name: "StudioCore", targets: ["StudioCore"]),
        .executable(name: "SueLrStudio", targets: ["SueLrStudio"]),
        .executable(name: "StudioCoreChecks", targets: ["StudioCoreChecks"]),
    ],
    targets: [
        .target(
            name: "StudioCore",
            path: "Sources/StudioCore"
        ),
        .executableTarget(
            name: "SueLrStudio",
            dependencies: ["StudioCore"],
            path: "Sources/SueLrStudio"
        ),
        .executableTarget(
            name: "StudioCoreChecks",
            dependencies: ["StudioCore"],
            path: "Sources/StudioCoreChecks"
        ),
    ]
)
