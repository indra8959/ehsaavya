import { StorefrontPageTitle } from './page-title.js';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Link, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import AccountActionIcon from './AccountActionIcon.jsx';
import './styles.css';
import HomePage from './HomePage.jsx';
import AdminPage from './AdminPage.jsx';
import ScanGalleryPage, { SingleScanPhoto } from './ScanGalleryPage.jsx';
import { trackStorefront } from './analytics.js';
import ProfilePage from './ProfilePage.jsx';
import SignOutButton from './SignOutButton.jsx';
import PolicyPage from './PolicyPage.jsx';
import { StoreNavContext } from './StoreNavbar.jsx';
import CheckoutPage from './CheckoutPage.jsx';
import CustomizationPage, { OrderFilePage } from './CustomizationPage.jsx';
import { OrderListPage, OrderPage } from './OrderPage.jsx';
import { CartPage, ProductPage } from './ProductPage.jsx';
import { CatalogProvider, getCartItems, useCatalog } from './books.jsx';



import { authRequest, loadGoogleIdentity } from './google-sign-in.js';

const views = {
  login: {
    heading: 'Welcome back.',
    intro: 'Sign in to find your saved stories and book orders.',
    submit: 'Sign in',
    prompt: 'New here?',
    action: 'Create an account',
    next: '/signup',
  },
  create: {
    heading: 'Start your story.',
    intro: 'Create an account to save your personalized books.',
    submit: 'Create account',
    prompt: 'Already have an account?',
    action: 'Sign in',
    next: '/login',
  },
  reset: {
    heading: 'Reset your password.',
    intro: 'Enter the email address linked to your account.',
    submit: 'Send reset code',
    prompt: '',
    action: 'Back to sign in',
    next: '/login',
  },
};

const storyCovers = [
  { image: '/catalog/cover.webp', theme: 'moonlit', subtitle: '& the Moonlit Forest' },
  { image: '/catalog/cover-love.webp', theme: 'love', subtitle: 'A Love Story' },
  { image: '/catalog/cover-personal.webp', theme: 'personal', subtitle: 'The Story of My Life' },
];

function MobileField() {
  return (
    <div className="group">
      <label className="field" htmlFor="mobile">Mobile number</label>
      <input className="entry" id="mobile" name="mobile" type="tel" autoComplete="tel"
        placeholder="9876543210" pattern="(?:[0-9]{10}|[+][1-9][0-9]{7,14})"
        title="Enter 10 digits for India, or include your international country code starting with +" required />
    </div>
  );
}

function AuthPage({ mode, verify = false, clientId, onSignIn, connectionError }) {
  const navigate = useNavigate();
  const location = useLocation();
  const pending = verify && location.state
    ? { email: location.state.email, challenge: location.state.challenge } : null;
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [googleMessage, setGoogleMessage] = useState('');
  const googleButton = useRef(null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const view = views[mode];
  const isReset = mode === 'reset';

  useEffect(() => {
    if (!clientId || isReset || verify) return;
    let active = true;
    let resizeObserver;
    loadGoogleIdentity().then(identity => {
      if (!active || !googleButton.current) return;
      identity.initialize({
        client_id: clientId,
        callback: async ({ credential }) => {
          setGoogleMessage('Verifying Google sign-in…');
          try {
            const session = await authRequest('google', { credential });
            onSignIn(session.user);
            setGoogleMessage('');
          } catch (error) {
            setGoogleMessage(error.message);
          }
        },
      });
      const container = googleButton.current;
      let renderedWidth = 0;
      const render = () => {
        const width = Math.min(400, container.clientWidth);
        if (!width || width === renderedWidth) return;
        container.replaceChildren();
        identity.renderButton(container, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          logo_alignment: 'center',
          width: String(width),
        });
        renderedWidth = width;
      };
      render();
      resizeObserver = new ResizeObserver(render);
      resizeObserver.observe(container);
    }).catch(error => { if (active) setGoogleMessage(error.message); });
    return () => {
      active = false;
      resizeObserver?.disconnect();
    };
  }, [clientId, isReset, verify, onSignIn]);

  async function runAuth(action) {
    if (busy) return;
    setBusy(true);
    setFeedback('');
    try {
      await action();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const email = fields.get('email');
    runAuth(async () => {
      if (pending) {
        const code = fields.get('code');
        const session = isReset
          ? await authRequest('reset/verify', { ...pending, code, password: fields.get('newPassword') })
          : await authRequest('signup/verify', { ...pending, code });
        onSignIn(session.user);
      } else if (isReset) {
        const { challenge } = await authRequest('reset', { email });
        navigate('/forgot-password/verify', { state: { ...location.state, email, challenge } });
      } else if (mode === 'create') {
        const { challenge } = await authRequest('signup', {
          email, password, name: fields.get('name').trim(), mobile: fields.get('mobile').trim(),
        });
        navigate('/signup/verify', { state: { ...location.state, email, challenge } });
      } else {
        const session = await authRequest('login', { email, password });
        onSignIn(session.user);
      }
      setPassword('');
      setShowPassword(false);
    });
  }

  function resendCode() {
    runAuth(async () => {
      const { challenge } = await authRequest(isReset ? 'reset/resend' : 'signup/resend', pending);
      navigate(location.pathname, { replace: true, state: { ...location.state, challenge } });
      setFeedback(isReset ? 'If an email account exists, a new reset code was sent.' : 'A new code was sent.');
    });
  }

  if (verify && (!pending?.email || !pending?.challenge)) {
    return <Navigate to={isReset ? '/forgot-password' : '/signup'} replace />;
  }

  return (
    <StoryLayout>
          <h1 id="heading">{pending && !isReset ? "Verify your email." : view.heading}</h1>
          <p className="intro" id="intro">{pending && isReset
            ? `If an email account exists for ${pending.email}, we sent a six-digit code. Enter it and choose a new password.`
            : pending ? `Enter the six-digit code sent to ${pending.email}.` : view.intro}</p>
          <div hidden={isReset || !!pending}>
            <div className="google-sign-in" ref={googleButton} />
            {googleMessage && <p className="feedback google-feedback" role="status">{googleMessage}</p>}
            <div className="divider">or use email</div>
          </div>
          {connectionError && <p className="feedback" role="status">{connectionError}</p>}
          <form onSubmit={handleSubmit}>
            {pending ? <>
              <div className="group">
                <label className="field" htmlFor="code">Verification code</label>
                <input key={pending.challenge} className="entry" id="code" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} autoFocus required />
              </div>
              {isReset && <div className="group">
                <label className="field" htmlFor="new-password">New password</label>
                <input className="entry" id="new-password" name="newPassword" type="password"
                  autoComplete="new-password" minLength={8} maxLength={128} required />
              </div>}
              <button className="primary" type="submit" disabled={busy}>
                {isReset ? 'Reset password and sign in' : 'Verify and create account'}
              </button>
              <p className="switch"><button type="button" className="text-button" disabled={busy} onClick={resendCode}>Send a new code</button></p>
            </> : <>
            {mode === 'create' && <div className="group">
              <label className="field" htmlFor="name">Full name</label>
              <input id="name" name="name" className="entry" autoComplete="name" maxLength={100} required />
            </div>}
            <div className="group"><label className="field" htmlFor="email">Email address</label><input id="email" name="email" className="entry" type="email" autoComplete="email" placeholder="you@example.com" required /></div>
            <div className="group" hidden={isReset}><label className="field" htmlFor="password">Password</label><div className="password-wrap"><input id="password" className="entry" type={showPassword ? "text" : "password"} autoComplete={mode === "create" ? "new-password" : "current-password"} placeholder="Enter your password" required={!isReset} disabled={isReset} value={password} minLength={mode === "create" ? 8 : 1} maxLength={128} onChange={event => setPassword(event.target.value)} /><button className="text-button toggle" type="button" aria-controls="password" aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>{showPassword ? "Hide" : "Show"}</button></div></div>
            <div className="forgot-row" hidden={mode !== "login"}><Link className="text-button" to="/forgot-password" state={{ next: location.state?.next }}>Forgot password?</Link></div>
            {mode === 'create' && <MobileField />}
            <button className="primary with-account-icon" type="submit" disabled={busy}>
              {mode === 'login' && !busy && <AccountActionIcon />}
              {busy ? 'Please wait…' : view.submit}
            </button>
            </>}
            {feedback && <p className="feedback" role="status">{feedback}</p>}
          </form>
          <p className="switch">
            {!pending && view.prompt && <>{view.prompt} </>}
            <Link className="text-button" to={pending ? (isReset ? '/forgot-password' : '/signup') : view.next} state={{ next: location.state?.next }}>
              {pending ? (isReset ? 'Change email address' : 'Back to signup') : view.action}
            </Link>
          </p>
    </StoryLayout>
  );
}

function StoryLayout({ children }) {
  const [sample, setSample] = useState('Anaya');
  const [coverIndex, setCoverIndex] = useState(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => {
      setCoverIndex(current => (current + 1) % storyCovers.length);
    }, 3000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <main data-cover-theme={storyCovers[coverIndex].theme}>
      <section className="showcase" aria-label="Personalized book preview">
        <div className="brand"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M12 6v15m0-15c-3-2.5-6-3-10-2v14c4-1 7-.5 10 2 3-2.5 6-3 10-2V4c-4-1-7-.5-10 2Z"/></svg>Ehsaavya</div>
        <span className="spark s1" aria-hidden="true">✧</span><span className="spark s2" aria-hidden="true">✦</span><span className="spark s3" aria-hidden="true">✧</span><span className="spark s4" aria-hidden="true">✦</span>
        <div className="album">
          {storyCovers.map(({ image, subtitle }, index) => (
            <img key={subtitle} className={`cover-art${index === coverIndex ? ' cover-art-current' : ''}`}
              src={image} alt="" />
          ))}
          <strong className="cover-name" id="cover-name">{sample.trim() || 'Anaya'}</strong>
          <span className="cover-subtitle">{storyCovers[coverIndex].subtitle}</span>
        </div>
        <h2>Every little reader<br />can be <em>the hero.</em></h2>
        <label className="sample" htmlFor="sample">Try a name on the cover <input id="sample" value={sample} onChange={event => setSample(event.target.value)} maxLength={24} autoComplete="off" spellCheck="false" /></label>
      </section>
      <section className="login" aria-labelledby="heading">
        <div className="panel">
          <div className="brand mobile-brand">✦ &nbsp;Ehsaavya</div>
          <div className="chapter" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M12 6v15m0-15c-3-2.5-6-3-10-2v14c4-1 7-.5 10 2 3-2.5 6-3 10-2V4c-4-1-7-.5-10 2Z"/></svg></div>
          {children}
        </div>
      </section>
    </main>
  );
}

function MobilePage({ onComplete, onSignOut, signOutError }) {
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy) return;
    const mobile = new FormData(event.currentTarget).get('mobile').trim();
    setBusy(true);
    setFeedback('');
    try {
      const { user } = await authRequest('mobile', { mobile });
      onComplete(user);
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <StoryLayout>
      <h1 id="heading">Add your mobile number.</h1>
      <p className="intro">Add a mobile number to complete your account.</p>
      <form onSubmit={handleSubmit}>
        <MobileField />
        <button className="primary" type="submit" disabled={busy}>Save mobile number</button>
      </form>
      <div className="switch"><SignOutButton onSignOut={onSignOut} error={signOutError} /></div>
      {feedback && <p className="feedback" role="status">{feedback}</p>}
    </StoryLayout>
  );
}

function App() {
  const { books } = useCatalog();
  const { pathname, search, state } = useLocation();
  const allowedReturn = /^\/(?:profile|checkout(?:\?order=order_[A-Za-z0-9]+)?|orders(?:\/order_[A-Za-z0-9]+(?:\/customize|\/files\/[a-f0-9]{32})?)?)$/;
  const returnTo = typeof state?.next === 'string' && allowedReturn.test(state.next) ? state.next : '/';

  const [cart, setCart] = useState(() => {
    try {
      const stored = JSON.parse(localStorage.getItem('love-vault-cart'));
      if (!Array.isArray(stored)) return [];
      return stored.flatMap(item => {
        if (typeof item === 'string') return [{ bookId: item, variantId: 'essential' }];
        return item?.bookId && item?.variantId ? [item] : [];
      });
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try { localStorage.setItem('love-vault-cart', JSON.stringify(cart)); }
    catch { /* Keep the cart usable when browser storage is unavailable. */ }
  }, [cart]);

  const [session, setSession] = useState(null);
  const [connectionError, setConnectionError] = useState('');
  const [signOutError, setSignOutError] = useState('');

  const analyticsPage = pathname === '/checkout' && !session?.user?.mobile ? null : pathname;

  useEffect(() => {
    if (analyticsPage) trackStorefront('page_view', analyticsPage);
  }, [analyticsPage]);

  useEffect(() => {
    authRequest('session').then(setSession).catch(() => {
      setConnectionError('Could not reach the local sign-in server.');
      setSession({ user: null, clientId: null });
    });
  }, []);

  function setUser(user) {
    setSession(current => ({ ...current, user }));
  }

  async function signOut() {
    setSignOutError('');
    try {
      await authRequest('logout', {});
      window.google?.accounts?.id?.disableAutoSelect();
      setUser(null);
    } catch (error) {
      setSignOutError(error.message);
    }
  }

  if (!session) return <StoryLayout><h1 id="heading">Loading…</h1></StoryLayout>;

  const { user, clientId } = session;
  const destination = user ? (user.mobile ? returnTo : '/complete-profile') : '/login';
  const auth = (mode, verify = false) => user
    ? <Navigate to={destination} state={returnTo !== '/' && !user.mobile ? { next: returnTo } : undefined} replace />
    : <AuthPage key={`${mode}:${verify}`} mode={mode} verify={verify} clientId={clientId}
        onSignIn={setUser} connectionError={connectionError} />;

  return (
    <StoreNavContext.Provider value={{ user, cartCount: getCartItems(cart, books).length }}>
      <ScrollOnNavigation />
      <Routes>
        <Route index element={user && !user.mobile
          ? <Navigate to="/complete-profile" replace />
          : <HomePage user={user} />} />
        <Route path="/products/:productId" element={<ProductPage
          onAdd={(bookId, variantId) => setCart(items =>
            items.some(item => item.bookId === bookId && item.variantId === variantId)
              ? items : [...items, { bookId, variantId }])} />} />
        <Route path="/cart" element={<CartPage cart={cart}
          onRemove={(bookId, variantId) => setCart(items =>
            items.filter(item => item.bookId !== bookId || item.variantId !== variantId))} />} />
        <Route path="/checkout" element={!user
          ? <Navigate to="/login" state={{ next: pathname + search }} replace />
          : !user.mobile
            ? <Navigate to="/complete-profile" state={{ next: pathname + search }} replace />
            : <CheckoutPage cart={cart} user={user}
              onPaid={paidItems => setCart(items => items.filter(item => !paidItems.some(paid =>
                paid.bookId === item.bookId && paid.variantId === item.variantId)))} />} />
        <Route element={user ? <Outlet /> : <Navigate to="/login" state={{ next: pathname }} replace />}>
          <Route path="/orders" element={<OrderListPage />} />
          <Route path="/orders/:orderId" element={<OrderPage />} />
          <Route path="/orders/:orderId/customize" element={<CustomizationPage />} />
          <Route path="/orders/:orderId/files/:fileId" element={<OrderFilePage />} />
        </Route>
        <Route path="/profile" element={!user
          ? <Navigate to="/login" state={{ next: '/profile' }} replace />
          : !user.mobile
            ? <Navigate to="/complete-profile" state={{ next: '/profile' }} replace />
            : <ProfilePage user={user} onSignOut={signOut} signOutError={signOutError} />} />
        <Route path="/privacy-policy" element={<PolicyPage />} />
        <Route path="/terms-and-conditions" element={<PolicyPage terms />} />
        <Route path="/login" element={auth('login')} />
        <Route path="/signup" element={auth('create')} />
        <Route path="/signup/verify" element={auth('create', true)} />
        <Route path="/forgot-password" element={auth('reset')} />
        <Route path="/forgot-password/verify" element={auth('reset', true)} />
        <Route path="/complete-profile" element={user && !user.mobile
          ? <MobilePage onComplete={setUser} onSignOut={signOut} signOutError={signOutError} />
          : <Navigate to={destination} replace />} />
        <Route path="/home" element={<Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to={destination} replace />} />
      </Routes>
    </StoreNavContext.Provider>
  );
}

function ScrollOnNavigation() {
  const { pathname, hash } = useLocation();

  useLayoutEffect(() => {
    const previous = window.history.scrollRestoration;
    window.history.scrollRestoration = 'manual';
    return () => { window.history.scrollRestoration = previous; };
  }, []);

  useLayoutEffect(() => {
    if (hash) {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    } else {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  }, [pathname, hash]);

  return null;
}

createRoot(document.getElementById('root')).render(
  <BrowserRouter>
    <CatalogProvider><StorefrontPageTitle /><Routes>
      <Route path="/gallery/:galleryId" element={<><ScrollOnNavigation /><ScanGalleryPage /></>} />
      <Route path="/photo/:source/:imageId" element={<><ScrollOnNavigation /><SingleScanPhoto /></>} />
      <Route path="/admin/*" element={<><ScrollOnNavigation /><AdminPage /></>} />
      <Route path="*" element={<App />} />
    </Routes></CatalogProvider>
  </BrowserRouter>,
);
