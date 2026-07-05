import type { CSSProperties, RefObject } from "react";

type SuggestionItem = {
  id: string;
  title: string;
  uploader: string | null;
  url: string;
};

type YoutubeNowPlaying = {
  id: string;
  title: string;
  url: string;
};

type MiniPlayerProps = {
  visible: boolean;
  layoutMode?: "inline" | "pinned";
  hiddenKeepAlive?: boolean;
  artworkUrl: string | null;
  currentMediaLabel: string | null;
  mediaIsPlaying: boolean;
  mediaShuffle: boolean;
  repeatMode: "all" | "one";
  onlineStreamingEnabled: boolean;
  nowPlayingSource: "local" | "youtube" | null;
  youtubeNowPlaying: YoutubeNowPlaying | null;
  youtubeEmbedUrl: string | null;
  youtubeDirectUrl: string | null;
  youtubePlaybackMode: "embed" | "direct";
  nowPlayingIsAudio: boolean;
  nowPlayingPath: string | null;
  audioRef: RefObject<HTMLAudioElement | null>;
  videoRef: RefObject<HTMLVideoElement | null>;
  youtubeDirectRef: RefObject<HTMLVideoElement | null>;
  toFileUrl: (absolutePath: string) => string;
  handleMediaEnded: () => void;
  ensureAudibleMedia: (element: HTMLMediaElement | null) => void;
  onStop: () => void;
  onToggleShuffle: () => void;
  onPrevious: () => void;
  onTogglePlayPause: () => void;
  onNext: () => void;
  onToggleRepeat: () => void;
  onToggleOnline: () => void;
  onDownloadCurrentStream: () => Promise<void> | void;
  onPlaySuggestion: (item: SuggestionItem) => void;
  onYoutubeDirectError: () => void;
  onAudioError: () => void;
  onVideoError: () => void;
  streamSuggestions: SuggestionItem[];
  streamSuggestionsLoading: boolean;
  showSuggestions: boolean;
  showMediaElements: boolean;
  isPinned: boolean;
  onPinToggle: () => void;
};

export function MiniPlayer({
  visible,
  layoutMode = "inline",
  hiddenKeepAlive = false,
  artworkUrl,
  currentMediaLabel,
  mediaIsPlaying,
  mediaShuffle,
  repeatMode,
  onlineStreamingEnabled,
  nowPlayingSource,
  youtubeNowPlaying,
  youtubeEmbedUrl,
  youtubeDirectUrl,
  youtubePlaybackMode,
  nowPlayingIsAudio,
  nowPlayingPath,
  audioRef,
  videoRef,
  youtubeDirectRef,
  toFileUrl,
  handleMediaEnded,
  ensureAudibleMedia,
  onStop,
  onToggleShuffle,
  onPrevious,
  onTogglePlayPause,
  onNext,
  onToggleRepeat,
  onToggleOnline,
  onDownloadCurrentStream,
  onPlaySuggestion,
  onYoutubeDirectError,
  onAudioError,
  onVideoError,
  streamSuggestions,
  streamSuggestionsLoading,
  showSuggestions,
  showMediaElements,
  isPinned,
  onPinToggle,
}: MiniPlayerProps) {
  if (!visible) {
    return null;
  }
  const className = `mini-player-floating ${layoutMode === "pinned" ? "mini-player-pinned" : ""} ${
    hiddenKeepAlive ? "mini-player-keepalive-hidden" : ""
  }`;
  return (
    <section className={className}>
      <div className="mini-player-top">
        <div
          className={`mini-cover ${mediaIsPlaying ? "mini-cover-spin" : ""}`}
          style={
            artworkUrl
              ? ({ backgroundImage: `url("${artworkUrl}")` } as CSSProperties)
              : undefined
          }
        />
        <div className="mini-meta">
          <p className="mini-title">{currentMediaLabel ?? "Now playing"}</p>
          <div className="mini-bars">
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
        </div>
        <button className="mini-pin-btn" onClick={onPinToggle} title={isPinned ? "Unpin player" : "Pin player"}>
          {isPinned ? "📍" : "📌"}
        </button>
        <button className="mini-close-btn" onClick={onStop} title="Close player">
          ✕
        </button>
      </div>
      <div className="mini-controls">
        <button onClick={onToggleShuffle} title="Shuffle">
          {mediaShuffle ? "🔀" : "➡"}
        </button>
        <button onClick={onPrevious} title="Previous">
          ⏮
        </button>
        <button onClick={onTogglePlayPause} title="Play/Pause">
          {mediaIsPlaying ? "⏸" : "▶"}
        </button>
        <button onClick={onNext} title="Next">
          ⏭
        </button>
        <button onClick={onToggleRepeat} title="Repeat">
          {repeatMode === "one" ? "🔂" : "🔁"}
        </button>
        <button onClick={onToggleOnline} title="Online streaming">
          {onlineStreamingEnabled ? "🌐" : "⦸"}
        </button>
        {nowPlayingSource === "youtube" && (
          <button onClick={() => void onDownloadCurrentStream()} title="Download current stream">
            ⬇
          </button>
        )}
      </div>
      {showMediaElements ? (
        nowPlayingSource === "youtube" && youtubeNowPlaying ? (
          youtubePlaybackMode === "direct" && youtubeDirectUrl ? (
            <video
              ref={youtubeDirectRef}
              className="mini-media-element mini-media-video"
              src={youtubeDirectUrl}
              autoPlay
              onPlay={() => ensureAudibleMedia(youtubeDirectRef.current)}
              onPause={() => void 0}
              onEnded={handleMediaEnded}
              onLoadedMetadata={(event) => ensureAudibleMedia(event.currentTarget)}
              onError={onYoutubeDirectError}
            />
          ) : youtubeEmbedUrl ? (
            <iframe
              className="mini-youtube-frame"
              src={youtubeEmbedUrl}
              title={`youtube-stream-${youtubeNowPlaying.id}`}
              allow="autoplay; encrypted-media; picture-in-picture"
              allowFullScreen={false}
            />
          ) : (
            <div className="mini-stream-paused">youtube stream paused</div>
          )
        ) : nowPlayingIsAudio ? (
          <audio
            ref={audioRef}
            className="mini-media-element mini-media-audio"
            src={toFileUrl(nowPlayingPath ?? "")}
            autoPlay
            onPlay={() => ensureAudibleMedia(audioRef.current)}
            onPause={() => void 0}
            onEnded={handleMediaEnded}
            onLoadedMetadata={(event) => ensureAudibleMedia(event.currentTarget)}
            onError={onAudioError}
          />
        ) : (
          <video
            ref={videoRef}
            className="mini-media-element mini-media-video"
            src={toFileUrl(nowPlayingPath ?? "")}
            autoPlay
            onPlay={() => ensureAudibleMedia(videoRef.current)}
            onPause={() => void 0}
            onEnded={handleMediaEnded}
            onLoadedMetadata={(event) => ensureAudibleMedia(event.currentTarget)}
            onError={onVideoError}
          />
        )
      ) : (
        <div className="mini-stream-paused">
          {nowPlayingSource ? "Pinned controls active" : "Nothing playing"}
        </div>
      )}
      {showSuggestions && (
        <div className="mini-suggestions">
          <p className="mini-suggestions-title">suggestions</p>
          {streamSuggestionsLoading ? (
            <p className="mini-suggestions-empty">loading...</p>
          ) : streamSuggestions.length === 0 ? (
            <p className="mini-suggestions-empty">none</p>
          ) : (
            streamSuggestions.map((item) => (
              <button
                key={item.id}
                className="mini-suggestion-item"
                onClick={() => onPlaySuggestion(item)}
                title={`${item.title}${item.uploader ? ` — ${item.uploader}` : ""}`}
              >
                {item.title}
              </button>
            ))
          )}
        </div>
      )}
    </section>
  );
}
