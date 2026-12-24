// 배경음은 버튼 두 요소만 참조한다. 검색과 카드 상태에 의존하지 않는다.
function bindSound(button, wave) {
  // 음악은 사용자가 버튼을 눌러야 시작한다. 같은 오디오 컨텍스트를 재사용한다.
  let audio, interval
  button.onclick = async () => {
    if (!audio) audio = new AudioContext()
    const on = !interval
    if (on) {
      await audio.resume()
      let step = 0
      const play = () => {
        const osc = audio.createOscillator(),
          gain = audio.createGain(),
          t = audio.currentTime
        osc.frequency.value = [
          392, 494, 587, 740, 659, 587, 494, 294, 330, 392, 494, 587, 523, 494,
          392, 330,
        ][step++ % 16]
        gain.gain.setValueAtTime(0, t)
        gain.gain.linearRampToValueAtTime(0.045, t + 0.04)
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 2.2)
        osc.connect(gain).connect(audio.destination)
        osc.start()
        osc.stop(t + 2.3)
      }
      play()
      interval = setInterval(play, 510)
    } else {
      clearInterval(interval)
      interval = null
      await audio.suspend()
    }
    button.setAttribute('aria-pressed', on)
    wave.setAttribute(
      'd',
      on ? 'M16 8q4 4 0 8M19 5q7 7 0 14' : 'm16 10 5 5m0-5-5 5',
    )
  }
}
