# Tracking, overlay continuity and equipment upload

## Implemented

- Confirmed Lab person tracks retain their last observation for 30 seconds, including tracks without an embedding. Strong ReID can recover a person through that interval. When appearance is unavailable, a strong, unambiguous same-position observation can recover the track. Tentative one-frame proposals still require confirmation. Expired tracks get a new ID.
- The equipment overlay smooths small stationary box movements. A stationary box can bridge a missed sample for up to two seconds, rendered dashed with its last observed time. The raw observation remains the input to occupancy, carrying and events. The operator can switch off Stabilise equipment boxes. Marked exports continue to use raw detections.
- Evaluation contains a separate Machines, plates & plate rack video upload before the analysis results. The operator draws named machine and plate-rack polygons. The editor supports dragging corners, undo, deleting zones, browser persistence and JSON save/load. Calibration is available while the model loads.
- Plate analysis uses the existing CAM04 ONNX weight_plate class at 0.25 confidence, sampling the uploaded video at 1 fps. It reports visible plate boxes, unique zone assignments, unassigned/overlapping observations, frame stepping and JSON export. Machines and plate racks are operator-calibrated polygons.
- Primary and secondary inference runs share the model and exclude concurrent runs through the interface.

## Verification

The client typecheck and build passed. Thirty client tests passed, including 30-second geometric retention, ReID recovery away from the old box, conflicting appearance, ambiguous matches, expiry, display-only missed observations and plate-zone assignment.

A contract test exercised the new plate-detection output through the existing analysis loop and YOLO decoder using saved CAM04 predictions. Both observations carried three weight_plate boxes into the callback and returned FrameInput. These are detector proposals awaiting visual validation.

The saved 60:00–63:00 replay contains 180 independent observations. Raw person fragments decreased from 60 in the earlier no-ReID replay to 54. It still produced zero TAKE and zero RETURN. This remains a limited tracking improvement. Complete person identity accuracy requires more labelled footage. The 55-sample test.webm 0:20–1:15 replay still produces zero TAKE and zero RETURN, with the previously documented held-dumbbell detector gap.

The distribution contains the new upload, polygon controls and overlay toggle. Local handler checks return the rebuilt page and JavaScript. PinchTab could not open a localhost socket and Chrome exited during launch. Browser interaction and the new plate video on the user's running console remain unverified from this execution environment.

## Code

- console-build/client/src/live/pipeline.ts
- console-build/client/src/live/detectionDisplay.ts
- console-build/client/src/live/inferenceRun.ts
- console-build/client/src/live/equipmentZones.ts
- console-build/client/src/EquipmentVideo.tsx
- console-build/client/src/Evaluation.tsx
- console-build/client/tests/trackingDisplay.test.ts
