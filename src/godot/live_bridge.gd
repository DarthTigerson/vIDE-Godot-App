extends SceneTree
# Live view bridge, launched by the vIDE Godot app instead of the plain game:
#   godot --path <project> -s <this file> -- --vide-live-port=N [--vide-live-scene=res://x.tscn]
# Loads the project's scene, then serves its frames as JPEG binary messages on
# ws://127.0.0.1:N. The user's project is never modified.

const MAX_WIDTH := 960
const FRAME_INTERVAL := 1.0 / 30.0
const JPEG_QUALITY := 0.7

var _server := TCPServer.new()
var _peers: Array[WebSocketPeer] = []
var _since_frame := 0.0


func _initialize() -> void:
	var port := 0
	var scene: String = ProjectSettings.get_setting("application/run/main_scene", "")
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--vide-live-port="):
			port = int(arg.get_slice("=", 1))
		elif arg.begins_with("--vide-live-scene="):
			scene = arg.get_slice("=", 1)
	if port > 0:
		var err := _server.listen(port, "127.0.0.1")
		if err == OK:
			print("[vide-live] serving frames on ws://127.0.0.1:%d" % port)
		else:
			push_error("vide-live: could not listen on port %d (%s)" % [port, error_string(err)])
	if scene.is_empty():
		push_error("vide-live: no main scene set and none given")
		return
	change_scene_to_file(scene)


func _process(delta: float) -> bool:
	while _server.is_listening() and _server.is_connection_available():
		var peer := WebSocketPeer.new()
		peer.outbound_buffer_size = 4 * 1024 * 1024
		if peer.accept_stream(_server.take_connection()) == OK:
			_peers.append(peer)
	for peer in _peers:
		peer.poll()
	_peers = _peers.filter(func(p: WebSocketPeer) -> bool: return p.get_ready_state() != WebSocketPeer.STATE_CLOSED)

	_since_frame += delta
	if _since_frame >= FRAME_INTERVAL and _has_open_peer():
		_since_frame = 0.0
		_send_frame()
	return false


func _has_open_peer() -> bool:
	for peer in _peers:
		if peer.get_ready_state() == WebSocketPeer.STATE_OPEN:
			return true
	return false


func _send_frame() -> void:
	var image := root.get_texture().get_image()
	if image == null:
		return
	if image.get_width() > MAX_WIDTH:
		image.resize(MAX_WIDTH, int(image.get_height() * float(MAX_WIDTH) / image.get_width()), Image.INTERPOLATE_BILINEAR)
	var jpeg := image.save_jpg_to_buffer(JPEG_QUALITY)
	for peer in _peers:
		# Skip a peer that has not drained the last frame, rather than queueing lag.
		if peer.get_ready_state() == WebSocketPeer.STATE_OPEN and peer.get_current_outbound_buffered_amount() == 0:
			peer.send(jpeg)
