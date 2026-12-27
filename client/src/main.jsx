import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import './style.css';

const API = import.meta.env.VITE_API_URL || 'http://localhost:4000';

function readStoredUser() {
  try {
    return JSON.parse(localStorage.getItem('user') || 'null');
  } catch {
    localStorage.removeItem('user');
    return null;
  }
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem('token') || '');
  const [user, setUser] = useState(readStoredUser);
  const [matches, setMatches] = useState([]);
  const [match, setMatch] = useState(null);
  const [balls, setBalls] = useState([]);
  const [leader, setLeader] = useState([]);
  const [chat, setChat] = useState([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [mode, setMode] = useState('login');
  const [message, setMessage] = useState('');
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [bucket, setBucket] = useState('0-5');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');

  const headers = useCallback(() => ({
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }), [token]);

  const request = useCallback(async (path, options = {}) => {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: { ...headers(), ...(options.headers || {}) },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
    return data;
  }, [headers]);

  const mergeBalls = useCallback((current, incoming) => {
    const bySequence = new Map(current.map((ball) => [ball.seq, ball]));
    incoming.forEach((ball) => bySequence.set(ball.seq, { ...bySequence.get(ball.seq), ...ball }));
    return [...bySequence.values()].sort((a, b) => a.seq - b.seq);
  }, []);

  const loadLeaderboard = useCallback(async (matchId) => {
    const data = await request(`/api/matches/${matchId}/leaderboard`);
    setLeader(data.leaderboard || []);
  }, [request]);

  useEffect(() => {
    let active = true;
    request('/api/matches')
      .then((list) => {
        if (!active) return;
        setMatches(list);
        if (list.length) setMatch(list[0]);
      })
      .catch((error) => setNotice(error.message));
    return () => { active = false; };
  }, [request]);

  useEffect(() => {
    if (!match?._id) return undefined;
    let active = true;
    const matchId = match._id;

    Promise.all([
      request(`/api/matches/${matchId}`),
      request(`/api/matches/${matchId}/balls?since=0`),
      request(`/api/matches/${matchId}/leaderboard`),
      request(`/api/matches/${matchId}/chat`),
    ]).then(([matchData, ballData, leaderboardData, chatData]) => {
      if (!active) return;
      setMatch(matchData);
      setBalls(ballData.balls || []);
      setLeader(leaderboardData.leaderboard || []);
      setChat(chatData.messages || []);
    }).catch((error) => setNotice(error.message));

    const socket = io(API, { transports: ['websocket', 'polling'] });
    socket.on('connect', () => {
      socket.emit('join-match', { matchId, since: 0 });
    });
    socket.on('replay', (payload) => {
      if (active) setBalls((current) => mergeBalls(current, payload.balls || []));
    });
    socket.on('ball', (ball) => {
      if (!active) return;
      setBalls((current) => mergeBalls(current, [ball]));
      if (ball.score) setMatch((current) => current ? { ...current, ...ball.score } : current);
    });
    socket.on('score', (score) => {
      if (active) setMatch((current) => current ? { ...current, ...score } : current);
    });
    socket.on('commentary', ({ seq, commentary }) => {
      if (active) setBalls((current) => current.map((ball) => ball.seq === seq ? { ...ball, commentary } : ball));
    });
    socket.on('chat', (newMessage) => {
      if (active) setChat((current) => [...current, newMessage].slice(-50));
    });
    socket.on('match-reset', ({ match: resetMatch }) => {
      if (!active) return;
      setMatch(resetMatch);
      setBalls([]);
      setLeader([]);
      setChat([]);
      setAnswer('');
      setNotice('Match restarted. A fresh demo innings has begun.');
    });

    const leaderboardRefresh = setInterval(() => {
      loadLeaderboard(matchId).catch(() => {});
    }, 15000);

    return () => {
      active = false;
      clearInterval(leaderboardRefresh);
      socket.disconnect();
    };
  }, [match?._id, request, mergeBalls, loadLeaderboard]);

  async function handleAuth(event) {
    event.preventDefault();
    setBusy('auth');
    try {
      const endpoint = mode === 'signup' ? 'signup' : 'login';
      const data = await request(`/api/auth/${endpoint}`, {
        method: 'POST',
        body: JSON.stringify({ email: email.trim(), password, name: name.trim() }),
      });
      setToken(data.token);
      setUser(data.user);
      localStorage.setItem('token', data.token);
      localStorage.setItem('user', JSON.stringify(data.user));
      setPassword('');
      setNotice(`Welcome${data.user?.name ? `, ${data.user.name}` : ''}!`);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy('');
    }
  }

  function logout() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setToken('');
    setUser(null);
    setNotice('You have been logged out.');
  }

  async function sendChat(event) {
    event.preventDefault();
    if (!message.trim() || !match) return;
    setBusy('chat');
    try {
      await request(`/api/matches/${match._id}/chat`, {
        method: 'POST',
        body: JSON.stringify({ text: message.trim() }),
      });
      setMessage('');
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy('');
    }
  }

  async function askMatch(event) {
    event.preventDefault();
    if (!question.trim() || !match) return;
    setBusy('ask');
    setAnswer('');
    try {
      const data = await request(`/api/matches/${match._id}/ask`, {
        method: 'POST',
        body: JSON.stringify({ question: question.trim() }),
      });
      setAnswer(data.answer);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy('');
    }
  }

  async function submitPrediction() {
    if (!user || !match) return;
    setBusy('prediction');
    try {
      await request(`/api/matches/${match._id}/predictions`, {
        method: 'POST',
        body: JSON.stringify({ innings: match.innings, over: Math.floor(match.legalBalls / 6), bucket }),
      });
      setNotice('Your prediction has been saved.');
      await loadLeaderboard(match._id);
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy('');
    }
  }

  async function startDemo() {
    if (!match) return;
    try {
      await request(`/api/matches/${match._id}/simulate`, { method: 'POST' });
      setNotice('Demo simulator started.');
    } catch (error) {
      setNotice(error.message);
    }
  }

  async function restartMatch() {
    if (!match || !window.confirm('Restart this demo match? This clears its balls, predictions, leaderboard points and chat.')) return;
    setBusy('restart');
    try {
      const data = await request(`/api/matches/${match._id}/restart`, { method: 'POST' });
      setMatch(data.match);
      setBalls([]);
      setLeader([]);
      setChat([]);
      setAnswer('');
      setNotice('Match restarted successfully.');
    } catch (error) {
      setNotice(error.message);
    } finally {
      setBusy('');
    }
  }

  const newestBalls = useMemo(() => [...balls].reverse().slice(0, 25), [balls]);
  const currentOver = match ? Math.floor((match.legalBalls || 0) / 6) : 0;

  if (!match) {
    return (
      <main className="app-shell">
        <Header user={user} onLogout={logout} />
        <section className="panel empty-state">
          <span className="eyebrow">MATCH CENTRE</span>
          <h1>No live match available</h1>
          <p>Start the API and make sure a match has been created in MongoDB.</p>
          {matches.map((item) => <button className="matchpick" key={item._id} onClick={() => setMatch(item)}>{item.title}</button>)}
        </section>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <Header user={user} onLogout={logout} />

      <section className="hero-card">
        <div className="hero-topline">
          <span className="live-pill"><i /> LIVE MATCH CENTRE</span>
          <span className="match-format">KRIKBUZZ • DEMO SERIES</span>
        </div>
        <p className="eyebrow">NOW PLAYING</p>
        <h1>{match.title}</h1>
        <div className="scoreboard">
          <div className="score-main">
            <strong>{match.runs}/{match.wickets}</strong>
            <span>{match.overs} overs</span>
          </div>
          <div className="score-stat"><span>RUN RATE</span><strong>{Number(match.runRate || 0).toFixed(2)}</strong></div>
          <div className="score-stat"><span>INNINGS</span><strong>{match.innings}</strong></div>
        </div>
        <div className="teams-line"><b>{match.battingTeam}</b> batting <span>•</span> vs {match.bowlingTeam} <em className="demo-tag">FICTIONAL DEMO PLAYERS</em></div>
        <div className="player-strip" aria-label="Players currently on the field">
          <div className="player-card striker-card"><span>STRIKER</span><strong>{match.currentStriker || 'Waiting for batter'}</strong><small>{(match.batterStats || []).find((p) => p.name === match.currentStriker)?.runs || 0} runs · {(match.batterStats || []).find((p) => p.name === match.currentStriker)?.balls || 0} balls</small></div>
          <div className="player-card"><span>NON-STRIKER</span><strong>{match.currentNonStriker || 'Waiting for batter'}</strong><small>{(match.batterStats || []).find((p) => p.name === match.currentNonStriker)?.runs || 0} runs · {(match.batterStats || []).find((p) => p.name === match.currentNonStriker)?.balls || 0} balls</small></div>
          <div className="player-card bowler-card"><span>BOWLER</span><strong>{match.currentBowler || 'Waiting for bowler'}</strong><small>{match.bowlingTeam}</small></div>
        </div>
        <div className="batter-scorecard">
          <div className="scorecard-title">BATTER SCORECARD</div>
          {(match.batterStats || []).filter((p) => p.balls > 0 || p.runs > 0 || p.name === match.currentStriker || p.name === match.currentNonStriker).slice(-4).map((player) => <div className="batter-score-row" key={player.name}><span>{player.name} {player.isOut ? '• OUT' : player.name === match.currentStriker ? '• STRIKING' : '• NOT OUT'}</span><b>{player.runs} <small>({player.balls})</small></b></div>)}
        </div>
      </section>

      <div className="content-grid">
        <section className="panel feed-panel">
          <div className="panel-heading">
            <div><span className="eyebrow">LIVE UPDATES</span><h2>Ball-by-ball commentary</h2></div>
            <span className="count-chip">{balls.length} deliveries</span>
          </div>
          {newestBalls.length ? (
            <div className="delivery-list">
              {newestBalls.map((ball) => (
                <article className="delivery" key={ball.seq}>
                  <span className="over-chip">{ball.over}.{ball.ballInOver}</span>
                  <span className={`result-chip ${ball.wicket ? 'wicket' : ''}`}>
                    {ball.wicket ? 'WICKET' : ball.kind === 'wide' ? 'WIDE' : `${ball.runs + ball.extras} RUN${ball.runs + ball.extras === 1 ? '' : 'S'}`}
                  </span>
                  <div className="delivery-copy">
                    <p>{ball.commentary || `${ball.striker || 'Batter'} facing ${ball.bowler || 'bowler'} — ${ball.result || 'delivery recorded'}.`}</p>
                    <small>{ball.striker || 'Batter'} vs {ball.bowler || 'Bowler'} · {ball.wicket ? `Wicket: ${ball.wicketType || 'dismissal'}` : ball.kind === 'wide' ? 'Extra: wide' : `${ball.runs} batter runs`} · Delivery #{ball.seq}</small>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-feed"><span className="empty-icon">◎</span><b>Waiting for the first delivery</b><p>New balls will appear here automatically.</p></div>
          )}
        </section>

        <aside className="sidebar">
          <section className="panel prediction-panel">
            <div className="panel-heading"><div><span className="eyebrow">FAN CHALLENGE</span><h2>Predict next over</h2></div><span className="feature-icon">↗</span></div>
            <p className="muted">Predict the total runs in over {currentOver} before the over begins.</p>
            <label className="field-label" htmlFor="run-bucket">RUNS IN NEXT OVER</label>
            <select id="run-bucket" value={bucket} onChange={(event) => setBucket(event.target.value)}>
              <option value="0-5">0–5 runs</option><option value="6-10">6–10 runs</option><option value="11+">11+ runs</option>
            </select>
            <button className="primary-button full-button" onClick={submitPrediction} disabled={!user || busy === 'prediction'}>
              {busy === 'prediction' ? 'Saving…' : 'Submit prediction'}
            </button>
            {!user && <small className="helper-text">Sign in below to submit your prediction.</small>}
          </section>

          <section className="panel leaderboard-panel">
            <div className="panel-heading"><div><span className="eyebrow">TOP FANS</span><h2>Leaderboard</h2></div><span className="feature-icon">♛</span></div>
            {leader.length ? leader.map((fan, index) => (
              <div className="rank-row" key={fan._id}>
                <span className={`rank-number rank-${index + 1}`}>{String(index + 1).padStart(2, '0')}</span>
                <span className="rank-name">{fan.name}</span>
                <b>{fan.points} <small>pts</small></b>
              </div>
            )) : <div className="leaderboard-empty"><p className="muted compact-empty">No fans on the leaderboard yet.</p><small>Sign in, predict the next over, and earn points when the over is completed. Your name will appear here automatically.</small></div>}
          </section>

          <section className="panel ask-panel">
            <div className="panel-heading"><div><span className="eyebrow">MATCH INSIGHTS</span><h2>Ask the match</h2></div><span className="ai-label">MATCH Q&A</span></div>
            <p className="muted">Ask a question about the match score and recent deliveries.</p>
            <form onSubmit={askMatch} className="stacked-form">
              <input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="e.g. What is the current run rate?" maxLength={500} required />
              <button className="primary-button" disabled={busy === 'ask'}>{busy === 'ask' ? 'Thinking…' : 'Ask question'}</button>
            </form>
            {answer && <div className="answer-box"><b>Match answer</b><p>{answer}</p></div>}
          </section>

          <section className="panel chat-panel">
            <div className="panel-heading"><div><span className="eyebrow">COMMUNITY</span><h2>Fan chat</h2></div><span className="online-indicator">● LIVE</span></div>
            <div className="chatlog" aria-live="polite">
              {chat.length ? chat.map((item, index) => (
                <p key={item._id || `${item.name}-${index}`}><b>{item.name}</b><span>{item.text}</span></p>
              )) : <div className="chat-empty">No messages yet. Start the conversation.</div>}
            </div>
            <form onSubmit={sendChat} className="stacked-form">
              <input value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Share your match reaction…" maxLength={300} required disabled={!user} />
              <button className="primary-button" disabled={!user || busy === 'chat'}>{busy === 'chat' ? 'Sending…' : 'Send message'}</button>
            </form>
            {!user && <small className="helper-text">Sign in below to join the fan chat.</small>}
          </section>

          {!user ? (
            <section className="panel auth-panel" id="fan-account">
              <div className="panel-heading"><div><span className="eyebrow">YOUR FAN ACCOUNT</span><h2>{mode === 'login' ? 'Welcome back' : 'Join the fans'}</h2></div><span className="feature-icon">◉</span></div>
              <p className="muted">Sign in to chat, make predictions and earn leaderboard points.</p>
              <form onSubmit={handleAuth} className="stacked-form">
                {mode === 'signup' && <input value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" autoComplete="name" required />}
                <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="Email address" autoComplete="email" required />
                <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Password (minimum 8 characters)" minLength={8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required />
                <button className="primary-button" disabled={busy === 'auth'}>{busy === 'auth' ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
              </form>
              <button className="text-button" onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>
                {mode === 'login' ? 'New to Krikbuzz? Create an account' : 'Already registered? Sign in'}
              </button>
            </section>
          ) : (
            <section className="panel account-card">
              <div><span className="eyebrow">SIGNED IN AS</span><h2>{user.name}</h2><p className="muted">{user.email}</p></div>
              <button className="secondary-button" onClick={logout}>Sign out</button>
            </section>
          )}
        </aside>
      </div>

      {user?.role === 'admin' && <div className="admin-actions"><button className="secondary-button" onClick={startDemo}>Start / resume simulator</button><button className="admin-button" onClick={restartMatch} disabled={busy === 'restart'}>{busy === 'restart' ? 'Restarting…' : '↻ Restart match'}</button></div>}
      {notice && <div className="toast" role="status" onClick={() => setNotice('')}>{notice}<button aria-label="Dismiss notification">×</button></div>}
      <footer><b>KRIKBUZZ LIVE</b><span>Live cricket. Real fans. One match centre.</span></footer>
    </main>
  );
}

function Header({ user, onLogout }) {
  return (
    <header className="site-header">
      <a className="brand" href="#top" aria-label="Krikbuzz Live home">KRIKBUZZ <span>LIVE</span></a>
      <div className="header-right">
        <span className="header-caption">THE LIVE CRICKET CENTRE</span>
        {user ? <><span className="user-pill">{user.name}</span><button className="header-action" onClick={onLogout}>Sign out</button></> : <a className="header-action" href="#fan-account">Fan sign in</a>}
      </div>
    </header>
  );
}

createRoot(document.getElementById('root')).render(<App />);
