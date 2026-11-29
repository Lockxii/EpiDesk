const sounds={start:'focus-start',end:'focus-end',task:'task-add',done:'task-done',reward:'focus-reward'} as const;
/** Local effects; playback failures (muted device/autoplay) never block a session. */
export function playFocusSound(kind:keyof typeof sounds){
  const audio=new Audio(`/sounds/${sounds[kind]}.m4a`);audio.volume=.3;void audio.play().catch(()=>{});
}
