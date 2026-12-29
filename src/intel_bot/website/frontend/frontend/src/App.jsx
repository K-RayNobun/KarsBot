import React, { useState, useEffect, useMemo } from 'react';
import { BrowserRouter as Router, Routes, Route, useParams, useNavigate, Navigate } from 'react-router-dom';
import axios from 'axios';
import { io } from 'socket.io-client';
import { useTranslation } from 'react-i18next';
import toast, { Toaster } from 'react-hot-toast';
import { X, Car, Star, MapPin, Search, ArrowLeft, Fuel, Gauge, Command, Smartphone, FileDown, Check, User, Bell, Share2, Zap, Shield, Moon, Sun, Crown, LayoutGrid, List, Sliders, Filter, ChevronDown, Languages, LogOut, Eye, EyeOff, Loader2, RotateCw } from 'lucide-react';
import WhatsAppConnection from './WhatsAppConnection';
import './index.css';
import './luxury.css';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/intel';
const api = axios.create({ baseURL: API_URL });

// Auth Interceptor & Error Handling
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const msg = error.response?.data?.error || "Connection error. Please try again.";
    if (error.response?.status !== 401) { // Don't toast for expected auth clicks
        toast.error(msg, { id: 'api-error' });
    }
    return Promise.reject(error);
  }
);

// --- UTILS ---
const formatShortPrice = (price) => {
  if (!price) return '0M';
  const val = typeof price === 'string' ? parseFloat(price.replace(/[^0-9]/g, '')) : price;
  return val >= 1000000 ? (val / 1000000).toFixed(1).replace('.0', '') + 'M' : val;
};
const formatFullPrice = (price) => {
  if (!price) return '0 FCFA';
  const val = typeof price === 'string' ? parseFloat(price.replace(/[^0-9]/g, '')) : price;
  return val.toLocaleString('en-US') + ' FCFA';
};
const getConditionLabel = (code) => {
  const map = { 'O.E': 'Occasion Europe', 'P.C': 'Premier Choix', 'O.C': 'Occasion Cameroun' };
  return map[code] || code;
};

// --- AUTH COMPONENTS (Simplified for brevity) ---
const AuthSelector = ({ onSelect }) => {
  const { t } = useTranslation();
  return (
    <div className="onboarding-screen">
      <div className="welcome-card" style={{ maxWidth: '450px', padding: '3.5rem', borderRadius: '24px', background: 'var(--card-bg)', backdropFilter: 'var(--backdrop-blur)', border: 'var(--card-border)' }}>
        <div className="welcome-icon" style={{ color: 'var(--lux-accent)', marginBottom: '1.5rem', display: 'flex', justifyContent: 'center' }}><Command size={48} /></div>
        <h1 className="serif" style={{ textAlign: 'center', fontSize: '2.5rem', marginBottom: '1rem' }}>{t('welcome.title')}</h1>
        <p className="welcome-text" style={{ textAlign: 'center', color: 'var(--lux-muted)', marginBottom: '3rem' }}>{t('welcome.subtitle')}</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', width: '100%' }}>
          <button className="lux-btn lux-btn-primary" onClick={() => onSelect('SIGNUP')}>{t('welcome.create_account')}</button>
          <button className="lux-btn" style={{ borderColor: 'var(--lux-border)', color: 'var(--lux-text)' }} onClick={() => onSelect('LOGIN')}>{t('welcome.sign_in')}</button>
        </div>
        <div style={{ marginTop: '2.5rem', fontSize: '0.75rem', color: 'var(--lux-muted)', textAlign: 'center' }}>
          <p>Demo Account: test@karcenter.com / kars2026</p>
        </div>
      </div>
    </div>
  );
};

const AuthForm = ({ type, onComplete, onBack }) => {
  const { t } = useTranslation();
  const [form, setForm] = useState({ email: '', password: '', full_name: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const endpoint = type === 'LOGIN' ? '/login' : '/register';
      const res = await api.post(endpoint, form);
      localStorage.setItem('token', res.data.token);
      localStorage.setItem('user', JSON.stringify(res.data.user));
      onComplete(res.data.user);
    } catch (err) {
      setError(err.response?.data?.error || 'Authentication failed. Please verify your credentials.');
    } finally {
      setLoading(false);
    }
  };

  const inputStyle = {
    width: '100%',
    padding: '1.25rem 1.5rem',
    background: 'rgba(255, 255, 255, 0.03)',
    border: '1px solid var(--lux-border)',
    borderRadius: '12px',
    color: 'var(--lux-text)',
    fontSize: '1rem',
    marginBottom: '1.5rem',
    outline: 'none',
    transition: 'all 0.3s'
  };

  return (
    <div className="onboarding-screen">
      <div className="auth-form" style={{ maxWidth: '480px', width: '100%', padding: 'var(--card-padding)', background: 'var(--card-bg)', backdropFilter: 'var(--backdrop-blur)', borderRadius: 'var(--border-radius-card)', border: 'var(--card-border)', boxShadow: 'var(--lux-shadow)' }}>
        <button onClick={onBack} style={{ background: 'transparent', border: 'none', color: 'var(--lux-muted)', display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '2rem', cursor: 'pointer', fontSize: '0.8rem', textTransform: 'uppercase', fontWeight: 800 }}><ArrowLeft size={16}/> {t('common.back')}</button>
        <h2 className="serif" style={{ fontSize: '2.5rem', marginBottom: '1rem' }}>{type === 'LOGIN' ? t('auth.login_title') : t('auth.signup_title')}</h2>
        <p style={{ color: 'var(--lux-muted)', marginBottom: '2.5rem', fontSize: '1rem' }}>{type === 'LOGIN' ? t('auth.login_subtitle') : t('auth.signup_subtitle')}</p>
        
        {error && (
          <div style={{ background: 'rgba(153, 27, 27, 0.15)', border: '1px solid var(--lux-accent)', padding: '1.25rem', borderRadius: '12px', color: '#ff8a8a', fontSize: '0.9rem', marginBottom: '2rem', display: 'flex', gap: '0.75rem', alignItems: 'center', fontWeight: 500 }}>
             < Zap size={18} />
             {error}
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {type === 'SIGNUP' && (
            <div className="form-group">
              <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--lux-muted)', marginBottom: '0.75rem', letterSpacing: '0.05em' }}>{t('auth.full_name')}</label>
              <input 
                style={inputStyle}
                type="text" 
                placeholder="Ex: John Doe"
                value={form.full_name}
                onChange={e => setForm({...form, full_name: e.target.value})}
                required
              />
            </div>
          )}
          <div className="form-group">
            <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--lux-muted)', marginBottom: '0.75rem', letterSpacing: '0.05em' }}>{t('auth.email')}</label>
            <input 
              style={inputStyle}
              type="email" 
              placeholder="name@company.com"
              value={form.email}
              onChange={e => setForm({...form, email: e.target.value})}
              required={type === 'SIGNUP'}
            />
          </div>
          <div className="form-group">
            <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: 800, textTransform: 'uppercase', color: 'var(--lux-muted)', marginBottom: '0.75rem', letterSpacing: '0.05em' }}>{t('auth.password')}</label>
            <div style={{ position: 'relative' }}>
              <input 
                style={{ ...inputStyle, paddingRight: '3.5rem', marginBottom: 0 }}
                type={showPassword ? 'text' : 'password'}
                placeholder="••••••••"
                value={form.password}
                onChange={e => setForm({...form, password: e.target.value})}
                required
              />
              <button
                type="button"
                onClick={() => setShowPassword(v => !v)}
                style={{
                  position: 'absolute',
                  right: '1.25rem',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'transparent',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--lux-muted)',
                  display: 'flex',
                  alignItems: 'center',
                  padding: 0
                }}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            <div style={{ marginBottom: '1.5rem' }} />
          </div>
          
          <button 
            className="lux-btn lux-btn-primary" 
            style={{ width: '100%', padding: '1.25rem', marginTop: '1rem', fontSize: '1rem' }}
            disabled={loading}
          >
            {loading ? '...' : (type === 'LOGIN' ? t('auth.login_btn') : t('auth.signup_btn'))}
          </button>
        </form>
      </div>
    </div>
  );
};

const IntroCarousel = ({ onComplete }) => {
  const { t } = useTranslation();
  const [slide, setSlide] = useState(0);
  const slides = [
    {
      title: t('intro.step1_title'),
      desc: t('intro.step1_desc'),
      icon: <Car size={60} color="var(--lux-accent)" />
    },
    {
      title: t('intro.step2_title'),
      desc: t('intro.step2_desc'),
      icon: <LayoutGrid size={60} color="var(--lux-accent)" />
    },
    {
      title: t('intro.step3_title'),
      desc: t('intro.step3_desc'),
      icon: <Filter size={60} color="var(--lux-accent)" />
    }
  ];

  return (
    <div className="onboarding-screen">
      <div className="welcome-card" style={{ maxWidth: '500px', background: 'white', padding: '3rem', borderRadius: '12px', textAlign: 'center', minHeight: '400px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '2rem' }}>
          {slides[slide].icon}
        </div>
        <h2 className="serif" style={{ marginBottom: '1rem', color: '#1a1a1a', fontSize: '1.8rem' }}>{slides[slide].title}</h2>
        <p style={{ color: 'var(--lux-muted)', marginBottom: '2rem', fontSize: '1.1rem', lineHeight: '1.6' }}>{slides[slide].desc}</p>
        
        <div style={{ display: 'flex', justifyContent: 'center', gap: '0.5rem', marginBottom: '3rem' }}>
          {slides.map((_, i) => (
            <div key={i} style={{ width: i === slide ? '24px' : '8px', height: '8px', borderRadius: '4px', background: i === slide ? 'var(--lux-accent)' : 'var(--lux-border)', transition: 'all 0.3s' }} />
          ))}
        </div>

        {slide < slides.length - 1 ? (
           <button className="lux-btn lux-btn-primary" style={{ width: '100%' }} onClick={() => setSlide(slide + 1)}>{t('intro.next')}</button>
        ) : (
           <button className="lux-btn lux-btn-primary" style={{ width: '100%', background: '#16a34a' }} onClick={onComplete}>{t('intro.get_started')}</button>
        )}
      </div>
    </div>
  );
};

const WhatsAppSync = ({ onComplete }) => {
  const { t } = useTranslation();
  const [qrCode, setQrCode] = useState(null);
  const [status, setStatus] = useState('FETCHING');
  const navigate = useNavigate();
  // Require 2 consecutive connected responses before redirecting,
  // so a stale cached response doesn't immediately flip us away from the QR screen.
  const connectedCountRef = React.useRef(0);

  useEffect(() => {
    // Run once on mount only — no status in dependency array to avoid re-registering.
    const interval = setInterval(() => {
      api.get('/qr').then(res => {
        if (res.data.connected) {
          connectedCountRef.current += 1;
          if (connectedCountRef.current >= 2) {
            setStatus('CONNECTED');
            clearInterval(interval);
            setTimeout(() => navigate('/onboarding/permission'), 1500);
          }
        } else {
          // Reset the counter whenever we get a non-connected response
          connectedCountRef.current = 0;
          if (res.data.qr) {
            setQrCode(res.data.qr);
            setStatus('SCAN_ME');
          } else {
            setStatus('FETCHING');
          }
        }
      }).catch(err => console.error('Error polling QR:', err));
    }, 3000);
    
    return () => clearInterval(interval);
  }, [navigate]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="onboarding-screen">
      <div className="welcome-card" style={{ maxWidth: '400px', background: 'white', padding: '3rem', borderRadius: '12px', textAlign: 'center' }}>
        <h2 className="serif" style={{ marginBottom: '1rem', color: '#1a1a1a' }}>Link WhatsApp</h2>
        <p style={{ color: 'var(--lux-muted)', marginBottom: '2rem' }}>Open WhatsApp on your phone and scan the code below to connect your Intel Bot.</p>
        
        <div style={{ background: '#f8fafc', border: '1px solid var(--lux-border)', padding: '2rem', borderRadius: '12px', minHeight: '250px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {status === 'FETCHING' && <div style={{ color: 'var(--lux-muted)' }}>Waiting for QR code generation...</div>}
          {status === 'SCAN_ME' && qrCode && <img src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(qrCode)}`} alt="WhatsApp Connection QR" />}
          {status === 'CONNECTED' && <div style={{ color: '#16a34a', fontWeight: 700 }}>✅ Connected Successfully!</div>}
        </div>

        <button className="lux-btn" style={{ width: '100%', marginTop: '2rem', color: 'var(--lux-muted)', border: '1px solid var(--lux-border)' }} onClick={() => navigate('/onboarding/permission')}>
          Skip / Already Connected
        </button>
      </div>
    </div>
  );
};

const PermissionGate = ({ onGrant }) => {
  const { t } = useTranslation();
  return (
    <div className="onboarding-screen">
      <div className="welcome-card" style={{ maxWidth: '480px', padding: '3.5rem', borderRadius: '24px', background: 'var(--card-bg)', backdropFilter: 'var(--backdrop-blur)', border: 'var(--card-border)', textAlign: 'center' }}>
        <div style={{ color: 'var(--lux-accent)', marginBottom: '1.5rem', display: 'flex', justifyContent: 'center' }}><Shield size={64} /></div>
        <h2 className="serif" style={{ fontSize: '2rem', marginBottom: '1.5rem' }}>{t('onboarding.permission_title')}</h2>
        <p style={{ color: 'var(--lux-text)', marginBottom: '1rem', lineHeight: '1.6' }}>{t('onboarding.permission_subtitle')}</p>
        <p style={{ color: 'var(--lux-muted)', marginBottom: '3rem', fontSize: '0.9rem' }}>{t('onboarding.permission_desc')}</p>
        <button className="lux-btn lux-btn-primary" style={{ width: '100%' }} onClick={onGrant}>
          {t('onboarding.permission_btn')}
        </button>
      </div>
    </div>
  );
};

const GroupSelector = ({ onComplete }) => {
  const { t } = useTranslation();
  const [groups, setGroups] = useState([]);
  const [selected, setSelected] = useState([]);
  const [loading, setLoading] = useState(true);
  const [displayCount, setDisplayCount] = useState(25);
  const [isSearchingMore, setIsSearchingMore] = useState(false);
  const navigate = useNavigate();

  const handleLoadMore = () => {
    setIsSearchingMore(true);
    setTimeout(() => {
      setDisplayCount(prev => prev + 15);
      setIsSearchingMore(false);
    }, 3500);
  };

  useEffect(() => {
    api.get('/groups').then(res => {
      const sortedGroups = (res.data.groups || []).sort((a, b) => (b.participantsCount || 0) - (a.participantsCount || 0));
      setGroups(sortedGroups);
      setLoading(false);
    });
  }, []);

  const toggleGroup = (id) => {
    setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  const handleFinish = () => {
    localStorage.setItem('trackedGroups', JSON.stringify(selected));
    onComplete();
    navigate('/');
  };

  const visibleGroups = groups.slice(0, displayCount);

  return (
    <div className="onboarding-screen">
      <div className="welcome-card" style={{ maxWidth: '750px', width: '90%', background: 'white', padding: '3rem', borderRadius: '24px' }}>
        <h2 className="serif" style={{ marginBottom: '0.5rem', color: '#1a1a1a' }}>Select Groups</h2>
        <p style={{ color: 'var(--lux-muted)', marginBottom: '2rem', fontSize: '0.9rem' }}>Choose the WhatsApp groups your Intel Bot should monitor for car ads.</p>

        <div style={{ maxHeight: '450px', overflowY: 'auto', marginBottom: '2rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: '0.75rem' }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--lux-muted)', gridColumn: '1 / -1' }}>Loading your WhatsApp groups...</div>
          ) : groups.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--lux-muted)', gridColumn: '1 / -1' }}>No groups found. Make sure you are in some auto groups!</div>
          ) : visibleGroups.map(g => (
            <div 
              key={g.id} 
              onClick={() => toggleGroup(g.id)}
              style={{ 
                padding: '1.25rem', 
                borderRadius: '12px', 
                border: `1px solid ${selected.includes(g.id) ? 'var(--lux-accent)' : '#eee'}`,
                background: selected.includes(g.id) ? 'rgba(153, 27, 27, 0.05)' : 'white',
                cursor: 'pointer',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                transition: 'all 0.2s'
              }}
            >
              <div>
                <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: '0.25rem' }}>{g.subject}</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--lux-muted)' }}>{g.participantsCount} participants</div>
              </div>
              {selected.includes(g.id) && <Check size={18} color="var(--lux-accent)" />}
            </div>
          ))}
        </div>
        
        {groups.length > displayCount && !loading && (
            <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
               <button className="lux-btn" onClick={handleLoadMore} disabled={isSearchingMore} style={{ minWidth: '220px' }}>
                 {isSearchingMore ? (
                    <span style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', justifyContent: 'center' }}>
                      <Loader2 size={16} className="spin" /> {t('onboarding.load_more')}
                    </span>
                 ) : t('onboarding.load_more_btn')}
               </button>
            </div>
        )}

        <button className="lux-btn lux-btn-primary" style={{ width: '100%' }} onClick={handleFinish}>
          Finish Setup ({selected.length} Selected)
        </button>
      </div>
    </div>
  );
};

// --- MAIN COMPONENTS ---

const Navbar = ({ uiMode, setUiMode, colorMode, setColorMode, onLogout }) => {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const [botStatus, setBotStatus] = useState('OFFLINE');
  const [unprocessedCount, setUnprocessedCount] = useState(0);
  const [showDisconnectModal, setShowDisconnectModal] = useState(false);

  useEffect(() => {
    const checkBot = () => {
      api.get('/status').then(res => {
        setBotStatus(res.data.status);
        setUnprocessedCount(res.data.unprocessedCount || 0);
      }).catch(() => setBotStatus('OFFLINE'));
    };
    checkBot();
    const interval = setInterval(checkBot, 20000); // Check every 20s
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (botStatus === 'DISCONNECTED' && !sessionStorage.getItem('disconnectModalDismissed')) {
      setShowDisconnectModal(true);
    }
  }, [botStatus]);

  const handleUnderstood = () => {
    sessionStorage.setItem('disconnectModalDismissed', 'true');
    setShowDisconnectModal(false);
  };

  const handleReconnect = () => {
    sessionStorage.setItem('disconnectModalDismissed', 'true');
    setShowDisconnectModal(false);
    navigate('/onboarding/sync');
  };

  const changeLanguage = (lng) => {
    i18n.changeLanguage(lng);
    api.post('/language', { language: lng }).catch(e => console.error("Could not sync language preference"));
  };

  const getStatusColor = () => {
    if (botStatus === 'CONNECTED') return '#22c55e';
    if (botStatus === 'SCAN_ME' || botStatus === 'RECONNECTING') return '#eab308';
    return '#ef4444';
  };

  return (
    <>
      <nav className="lux-nav">
        <div className="lux-logo" onClick={() => navigate('/')} style={{ cursor: 'pointer' }}>
        <img src="/Logo Kars.jpg" alt="Logo" className="lux-logo-img" />
        <div style={{ display: 'flex', flexDirection: 'column' }}>
           <span className={uiMode === 'premium' ? 'serif' : ''}>{t('welcome.title')}</span>
           <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.6rem', fontWeight: 800, color: 'var(--lux-muted)' }}>
              <div style={{ width: '6px', height: '6px', borderRadius: '50%', background: getStatusColor(), boxShadow: `0 0 8px ${getStatusColor()}` }} className="pulse"></div>
              {botStatus.replace('_', ' ')}
              {botStatus === 'CONNECTED' && unprocessedCount > 0 && (
                <span style={{ color: 'var(--lux-accent)', marginLeft: '0.5rem', opacity: 0.8 }}>
                  • {unprocessedCount} {t('nav.pending_messages', { count: unprocessedCount })}
                </span>
              )}
           </div>
        </div>
      </div>
      
      <div className="theme-toggles">
        <div className="toggle-pill">
           <Languages size={14} style={{ marginLeft: '1rem', color: 'var(--lux-muted)' }} />
           <button className={`toggle-item ${i18n.language.startsWith('en') ? 'active' : ''}`} onClick={() => changeLanguage('en')}>EN</button>
           <button className={`toggle-item ${i18n.language.startsWith('fr') ? 'active' : ''}`} onClick={() => changeLanguage('fr')}>FR</button>
        </div>
        
        <div style={{ display: 'flex', gap: '1.5rem', alignItems: 'center', marginRight: '1rem' }}>
          <span 
            style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--lux-muted)', cursor: 'pointer', textTransform: 'uppercase' }} 
            onClick={() => navigate('/faq')}
          >
            {t('nav.faq')}
          </span>
          <span 
            style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--lux-muted)', cursor: 'pointer', textTransform: 'uppercase' }} 
            onClick={() => navigate('/contact')}
          >
            {t('nav.contact')}
          </span>
          <div style={{ cursor: 'pointer' }} onClick={() => navigate('/myspace')}>
            <Bell size={20} color="var(--lux-muted)" />
          </div>
          <div style={{ cursor: 'pointer' }} onClick={() => navigate('/myspace')}>
            <User size={20} color="var(--lux-muted)" />
          </div>
          <div 
            style={{ cursor: 'pointer', marginLeft: '0.5rem', color: 'var(--lux-accent)' }} 
            onClick={onLogout}
            title={t('nav.logout')}
          >
            <LogOut size={20} />
          </div>
        </div>
      </div>
    </nav>

    {showDisconnectModal && (
      <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999, backdropFilter: 'blur(5px)' }}>
        <div className="lux-card" style={{ padding: '2.5rem', maxWidth: '400px', textAlign: 'center', boxShadow: 'var(--lux-shadow)' }}>
          <h2 style={{ fontSize: '1.4rem', marginBottom: '1rem', color: '#ef4444' }}>WhatsApp Disconnected</h2>
          <p style={{ color: 'var(--lux-muted)', marginBottom: '2rem', fontSize: '0.95rem', lineHeight: '1.5' }}>
            We've detected that your WhatsApp account is no longer connected. As a result, you will not receive any new vehicle announcements or live alerts.
          </p>
          <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
            <button className="lux-btn" style={{ flex: 1 }} onClick={handleUnderstood}>Understood</button>
            <button className="lux-btn lux-btn-primary" style={{ flex: 1 }} onClick={handleReconnect}>Reconnect</button>
          </div>
        </div>
      </div>
    )}
    </>
  );
};

const CarRegistry = ({ uiMode }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [data, setData] = useState([]);
  const [view, setView] = useState('grid');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [listingType, setListingType] = useState('VENTE');
  const [filters, setFilters] = useState({
    query: '',
    minPrice: '',
    maxPrice: '',
    condition: 'ALL'
  });

  useEffect(() => { 
    api.get('/ads').then(res => setData(res.data || [])); 
  }, []);

  const filteredData = useMemo(() => {
    return data.filter(car => {
      // Marketplace intent filter
      if (car.type && car.type !== listingType) return false;

      const matchQuery = car.model.toLowerCase().includes(filters.query.toLowerCase()) || 
                         car.city.toLowerCase().includes(filters.query.toLowerCase());
      
      const price = typeof car.price === 'string' ? parseFloat(car.price.replace(/[^0-9]/g, '')) : car.price;
      const matchMin = !filters.minPrice || price >= parseInt(filters.minPrice);
      const matchMax = !filters.maxPrice || price <= parseInt(filters.maxPrice);
      const matchCond = filters.condition === 'ALL' || car.condition === filters.condition;
      
      return matchQuery && matchMin && matchMax && matchCond;
    });
  }, [data, filters, listingType]);

  return (
    <div className="lux-container">
      <div className="lux-stats-bar" style={{ marginBottom: '3rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div style={{ display: 'flex', background: 'var(--lux-card)', padding: '4px', borderRadius: '12px', border: '1px solid var(--lux-border)' }}>
          <button 
             className={`lux-btn ${listingType === 'VENTE' ? 'lux-btn-primary' : ''}`} 
             style={{ padding: '0.5rem 1.75rem', fontSize: '0.75rem', borderRadius: '8px', border: 'none' }}
             onClick={() => setListingType('VENTE')}
          >
            {t('nav.for_sale')}
          </button>
          <button 
             className={`lux-btn ${listingType === 'ACHAT' ? 'lux-btn-primary' : ''}`} 
             style={{ padding: '0.5rem 1.75rem', fontSize: '0.75rem', borderRadius: '8px', border: 'none' }}
             onClick={() => setListingType('ACHAT')}
          >
            {t('nav.wanted')}
          </button>
        </div>

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginLeft: 'auto' }}>
           <button onClick={() => setView('grid')} style={{ background: 'transparent', border: 'none', color: view === 'grid' ? 'var(--lux-accent)' : 'var(--lux-muted)' }}><LayoutGrid size={20}/></button>
           <button onClick={() => setView('list')} style={{ background: 'transparent', border: 'none', color: view === 'list' ? 'var(--lux-accent)' : 'var(--lux-muted)' }}><List size={20}/></button>
        </div>
      </div>

      {/* --- SEARCH & FILTERS --- */}
      <div className="search-container">
        <div className="search-input-wrapper">
          <div className="search-icon-pos"><Search size={20} /></div>
          <input 
            type="text" 
            className="search-input" 
            placeholder={t('dashboard.search_placeholder')} 
            value={filters.query}
            onChange={(e) => setFilters({...filters, query: e.target.value})}
          />
          <button className={`advanced-btn ${showAdvanced ? 'active' : ''}`} onClick={() => setShowAdvanced(!showAdvanced)}>
            <Sliders size={16} /> <span className="hide-mobile">Filters</span>
          </button>
        </div>

        {showAdvanced && (
          <div className="advanced-panel">
            <div className="filter-grid">
              <div className="filter-group">
                <label>Price Range (FCFA)</label>
                <div className="range-inputs">
                  <input type="number" placeholder="Min" value={filters.minPrice} onChange={(e) => setFilters({...filters, minPrice: e.target.value})} />
                  <span style={{color: 'var(--lux-muted)'}}>-</span>
                  <input type="number" placeholder="Max" value={filters.maxPrice} onChange={(e) => setFilters({...filters, maxPrice: e.target.value})} />
                </div>
              </div>

              <div className="filter-group">
                <label>Condition</label>
                <div className="toggle-group">
                  {['ALL', 'O.E', 'P.C', 'O.C'].map(c => (
                    <button 
                      key={c} 
                      className={`pill-toggle ${filters.condition === c ? 'active' : ''}`}
                      onClick={() => setFilters({...filters, condition: c})}
                    >
                      {c === 'ALL' ? 'All' : c}
                    </button>
                  ))}
                </div>
              </div>
              
              <div className="filter-group" style={{ display: 'flex', alignItems: 'flex-end' }}>
                <button 
                  className="lux-btn" 
                  style={{ width: '100%', fontSize: '0.7rem' }}
                  onClick={() => setFilters({ query: '', minPrice: '', maxPrice: '', condition: 'ALL' })}
                >
                  Clear All Filters
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {view === 'grid' ? (
        <div className="lux-grid">
          {filteredData.map(car => (
            <div key={car.id} className="lux-card" onClick={() => navigate(`/car/${car.id}`)} style={{ cursor: 'pointer', padding: 0, overflow: 'hidden', borderRadius: '12px' }}>
               <div style={{ height: '220px', width: '100%', background: 'var(--lux-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                  {car.media_urls && car.media_urls.length > 0 ? (
                    <img 
                      src={`${API_URL.replace('/api/intel', '')}${car.media_urls[0]}`} 
                      alt={car.model} 
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    <Car size={40} color="var(--lux-muted)" strokeWidth={0.5} />
                  )}
               </div>
               <div style={{ padding: '1rem 1.25rem' }}>
                 <h3 className={uiMode === 'premium' ? 'serif' : ''} style={{ fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.3rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                   {car.model} ({car.year || 'N/A'})
                 </h3>
                 <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                   <div className="lux-card-price" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--lux-accent)' }}>
                     {car.type === 'ACHAT' ? `Budget: ${formatFullPrice(car.price)}` : formatFullPrice(car.price)}
                   </div>
                   <div style={{ fontSize: '0.65rem', color: 'var(--lux-muted)', fontWeight: 500, display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                     <MapPin size={10} /> {car.city}
                   </div>
                 </div>
               </div>
            </div>
          ))}
        </div>
      ) : (
        <table className="lux-table" style={{ tableLayout: 'fixed' }}>
          <thead>
            <tr>
              <th style={{ width: '30%' }}>Vehicle</th>
              <th style={{ width: '10%' }}>Year</th>
              <th style={{ width: '20%' }}>City</th>
              <th style={{ width: '20%' }}>Cond.</th>
              <th style={{ width: '20%' }}>Price</th>
            </tr>
          </thead>
          <tbody>
            {filteredData.map(car => (
              <tr key={car.id} onClick={() => navigate(`/car/${car.id}`)} style={{ cursor: 'pointer' }}>
                <td style={{ fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{car.model}</td>
                <td>{car.year}</td>
                <td>{car.city}</td>
                <td>{getConditionLabel(car.condition)}</td>
                <td style={{ color: 'var(--lux-accent)', fontWeight: 800 }}>{formatFullPrice(car.price)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};
const CarDetail = () => {
  const { t } = useTranslation();
  const { id } = useParams();
  const navigate = useNavigate();
  const [car, setCar] = useState(null);
  useEffect(() => { api.get(`/ads/${id}`).then(res => setCar(res.data)).catch(() => navigate('/')); }, [id, navigate]);
  if (!car) return null;
  return (
    <div className="lux-container">
      <button onClick={() => navigate(-1)} style={{ background: 'transparent', border: 'none', color: 'var(--lux-muted)', display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '2rem', cursor: 'pointer' }}><ArrowLeft size={16}/> Back</button>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4rem' }}>
        <div style={{ aspectRatio: '16/10', background: 'var(--lux-border)', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
          {car.media_urls && car.media_urls.length > 0 ? (
            <img 
              src={`${API_URL.replace('/api/intel', '')}${car.media_urls[0]}`} 
              alt={car.model} 
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            />
          ) : (
            <Car size={100} color="var(--lux-muted)" strokeWidth={0.5} />
          )}
        </div>
        <div>
          <h1 className="serif" style={{ fontSize: '3rem', fontWeight: 300, marginBottom: '1rem' }}>{car.model}</h1>
          <div style={{ fontSize: '2rem', color: 'var(--lux-accent)', fontWeight: 700, marginBottom: '2rem' }}>{car.price_text}</div>
          <div style={{ borderTop: '1px solid var(--lux-border)', paddingTop: '2rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem' }}>
            <div><label style={{ fontSize: '0.6rem', color: 'var(--lux-muted)', textTransform: 'uppercase' }}>Year</label><p>{car.year}</p></div>
            <div><label style={{ fontSize: '0.6rem', color: 'var(--lux-muted)', textTransform: 'uppercase' }}>Location</label><p>{car.city}</p></div>
          </div>
          <div style={{ display: 'flex', gap: '1rem', marginTop: '3rem' }}>
            <button className="lux-btn lux-btn-primary" style={{ flex: 2, padding: '1.25rem' }}>Contact Vendor</button>
            <button 
              className="lux-btn" 
              style={{ flex: 1, border: '1px solid var(--lux-border)' }}
              onClick={() => {
                const name = prompt("Enter inventory name (or chose from Space):");
                if (name) {
                  api.post('/inventories', { name }).then(res => {
                     api.post('/inventories/add', { inventory_id: res.data.id, car_id: car.id }).then(() => alert("Added to Inventory!"));
                  });
                }
              }}
            >
              <Smartphone size={18} style={{marginRight: 8}}/> Save
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const ContactUs = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [form, setForm] = useState({ subject: t('contact.default_subject'), message: '' });
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    api.post('/feedback', form).then(() => setSubmitted(true));
  };

  if (submitted) {
    return (
      <div className="lux-container" style={{ textAlign: 'center', paddingTop: '10rem' }}>
        <div style={{ color: 'var(--lux-accent)', marginBottom: '1rem' }}><Check size={48} /></div>
        <h1 className="serif">{t('contact.success_title')}</h1>
        <p style={{ color: 'var(--lux-muted)' }}>{t('contact.success_desc')}</p>
        <button className="lux-btn" style={{ marginTop: '2rem' }} onClick={() => navigate('/')}>{t('common.back')}</button>
      </div>
    );
  }

  return (
    <div className="lux-container" style={{ maxWidth: '800px', margin: '0 auto', paddingTop: '5rem', paddingBottom: '10rem' }}>
       <h1 className="serif" style={{ fontSize: '3.5rem', fontWeight: 300, marginBottom: '1rem' }}>{t('contact.title')}</h1>
       <p style={{ color: 'var(--lux-muted)', marginBottom: '4rem' }}>{t('contact.subtitle')}</p>
       
       <form onSubmit={handleSubmit} style={{ background: 'var(--card-bg)', padding: '3rem', borderRadius: '24px', border: 'var(--card-border)', backdropFilter: 'var(--backdrop-blur)' }}>
          <div style={{ marginBottom: '2rem' }}>
            <label className="chars-title" style={{ display: 'block', marginBottom: '0.5rem' }}>{t('contact.topic')}</label>
            <select 
              className="form-input" 
              value={form.subject} 
              onChange={e => setForm({...form, subject: e.target.value})}
              style={{ width: '100%', height: '3.5rem', background: 'rgba(255,255,255,0.05)', color: 'white', border: '1px solid var(--lux-border)', borderRadius: '12px', padding: '0 1rem' }}
            >
              <option value="Request Personalization">{t('contact.opt_personalize')}</option>
              <option value="Platform Remark">{t('contact.opt_remark')}</option>
              <option value="Technical Sourcing Request">{t('contact.opt_sourcing')}</option>
              <option value="Deceased Listing Report">{t('contact.opt_report')}</option>
            </select>
          </div>

          <div style={{ marginBottom: '3rem' }}>
            <label className="chars-title" style={{ display: 'block', marginBottom: '0.5rem' }}>{t('contact.message_label')}</label>
            <textarea 
              className="form-input" 
              placeholder={t('contact.message_placeholder')}
              required
              rows={6}
              value={form.message}
              onChange={e => setForm({...form, message: e.target.value})}
              style={{ width: '100%', padding: '1rem', height: 'auto', background: 'rgba(255,255,255,0.05)', color: 'white', border: '1px solid var(--lux-border)', borderRadius: '12px' }}
            />
          </div>

          <button type="submit" className="lux-btn lux-btn-primary" style={{ width: '100%', padding: '1.25rem' }}>{t('contact.send_btn')}</button>
       </form>

       <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem', marginTop: '5rem', textAlign: 'left' }}>
          <div style={{ padding: '2rem', background: 'var(--lux-card)', border: '1px solid var(--lux-border)', borderRadius: '20px' }}>
             <h3 style={{ fontSize: '0.7rem', fontWeight: 900, textTransform: 'uppercase', color: 'var(--lux-muted)' }}>{t('contact.hotline')}</h3>
             <p style={{ fontWeight: 700 }}>+237 655 39 59 23</p>
          </div>
          <div style={{ padding: '2rem', background: 'var(--lux-card)', border: '1px solid var(--lux-border)', borderRadius: '20px' }}>
             <h3 style={{ fontSize: '0.7rem', fontWeight: 900, textTransform: 'uppercase', color: 'var(--lux-muted)' }}>{t('contact.email_title')}</h3>
             <p style={{ fontWeight: 700 }}>concierge@karcenter.com</p>
          </div>
       </div>
    </div>
  );
};

const FAQPage = () => {
  const { t } = useTranslation();
  const faqs = [
    { q: t('faq.q1'), a: t('faq.a1') },
    { q: t('faq.q2'), a: t('faq.a2') },
    { q: t('faq.q3'), a: t('faq.a3') },
    { q: t('faq.q4'), a: t('faq.a4') },
    { q: t('faq.q5'), a: t('faq.a5') },
    { q: t('faq.q6'), a: t('faq.a6') },
    { q: t('faq.q7'), a: t('faq.a7') },
    { q: t('faq.q8'), a: t('faq.a8') },
    { q: t('faq.q9'), a: t('faq.a9') },
    { q: t('faq.q10'), a: t('faq.a10') }
  ];

  const [openIndex, setOpenIndex] = useState(null);

  const toggleFAQ = (index) => {
    setOpenIndex(openIndex === index ? null : index);
  };

  return (
    <div className="lux-container" style={{ maxWidth: '800px', margin: '0 auto', paddingTop: '5rem', paddingBottom: '10rem' }}>
       <h1 className="serif" style={{ fontSize: '3.5rem', fontWeight: 300, marginBottom: '1rem' }}>{t('faq.title')}</h1>
       <p style={{ color: 'var(--lux-muted)', marginBottom: '4rem' }}>{t('faq.subtitle')}</p>
       
       <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {faqs.map((faq, index) => {
             const isOpen = openIndex === index;
             return (
               <div 
                 key={index} 
                 style={{ 
                   background: isOpen ? 'white' : 'var(--lux-border)', 
                   borderRadius: '16px', 
                   overflow: 'hidden',
                   transition: 'all 0.3s ease',
                   boxShadow: isOpen ? '0 10px 30px rgba(0,0,0,0.05)' : 'none',
                   border: isOpen ? '1px solid #e2e8f0' : '1px solid transparent'
                 }}
               >
                 <div 
                   onClick={() => toggleFAQ(index)}
                   style={{ 
                     padding: '1.5rem 2rem', 
                     cursor: 'pointer', 
                     display: 'flex', 
                     justifyContent: 'space-between', 
                     alignItems: 'center',
                     background: isOpen ? 'white' : 'transparent'
                   }}
                 >
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 700, margin: 0, color: '#000000' }}>
                       <span style={{ color: 'var(--lux-accent)', marginRight: '0.75rem' }}>Q{index + 1}.</span> 
                       {faq.q}
                    </h3>
                    <div style={{ color: '#000000', transform: isOpen ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.4s cubic-bezier(0.4, 0, 0.2, 1)' }}>
                       <ChevronDown size={20} />
                    </div>
                 </div>
                 
                 <div 
                   style={{ 
                     maxHeight: isOpen ? '500px' : '0px', 
                     opacity: isOpen ? 1 : 0, 
                     transition: 'all 0.4s cubic-bezier(0.4, 0, 0.2, 1)',
                     background: 'white'
                   }}
                 >
                    <div style={{ padding: '0 2rem 1.5rem 2rem' }}>
                       <p style={{ color: '#333333', lineHeight: '1.7', margin: 0, paddingTop: '1rem', borderTop: '1px solid #f1f5f9' }}>
                         {faq.a}
                       </p>
                    </div>
                 </div>
               </div>
             );
          })}
       </div>
    </div>
  );
};

const MySpace = ({ uiMode, setUiMode, colorMode, setColorMode }) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const trackedGroups = JSON.parse(localStorage.getItem('trackedGroups') || '[]');
  const [inventories, setInventories] = useState([]);
  const [allGroups, setAllGroups] = useState([]);
  const [broadcasting, setBroadcasting] = useState(null);
  const [alerts, setAlerts] = useState([]);

  useEffect(() => {
    api.get('/inventories').then(res => setInventories(res.data || []));
    api.get('/groups').then(res => setAllGroups(res.data.groups || []));
    api.get('/alerts').then(res => setAlerts(res.data || []));
  }, []);

  const handleBroadcast = (jid) => {
    setBroadcasting(jid);
    const msg = "🚀 Kar Center Intel: System Sync in progress. This group is now under active intelligence monitoring.";
    api.post('/broadcast', { jid, message: msg })
      .then(() => alert("Broadcast Sent!"))
      .catch(() => alert("Failed to broadcast. Bot might be offline."))
      .finally(() => setBroadcasting(null));
  };

  const createInv = () => {
    const name = prompt("New Inventory Name:");
    if (name) api.post('/inventories', { name }).then(() => api.get('/inventories').then(res => setInventories(res.data)));
  };

  const createWantedCar = () => {
    const model = prompt("Enter specific Car Model to track (e.g. 'Toyota Rav4'):");
    if (model) {
       api.post('/wanted-cars', { model }).then(() => alert("Added to Sourcing Radar!"));
    }
  };

  const handleDisconnect = async () => {
    if (window.confirm("Are you sure you want to disconnect your WhatsApp? This will stop monitoring and clear your session.")) {
      try {
        await api.post('/whatsapp/disconnect');
        localStorage.removeItem('trackedGroups');
        // Allow the disconnect modal to show again on next disconnection
        sessionStorage.removeItem('disconnectModalDismissed');
        toast.success("WhatsApp Disconnected");
        navigate('/onboarding/sync');
      } catch (err) {
        toast.error("Failed to disconnect WhatsApp");
      }
    }
  };

  const activeGroups = allGroups.filter(g => trackedGroups.includes(g.id));

  return (
    <div className="lux-container" style={{ paddingBottom: '10rem' }}>
      <div className="detail-header">
        <h1 className="serif" style={{ fontSize: '3rem', fontWeight: 300, marginBottom: '0.5rem' }}>My Space</h1>
        <p style={{ color: 'var(--lux-muted)' }}>Manage your personal intel tracking and custom car inventories.</p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 350px', gap: '3rem', marginTop: '4rem' }}>
        <div>
          <div style={{ marginBottom: '4rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
              <h2 className="chars-title">Custom Inventories</h2>
              <button className="lux-btn" style={{ fontSize: '0.7rem' }} onClick={createInv}>+ Create New</button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '1rem' }}>
               {inventories.map(inv => (
                 <div key={inv.id} className="lux-card" style={{ padding: '1.5rem', cursor: 'pointer' }} onClick={() => navigate(`/inventory/${inv.id}`)}>
                    <div style={{ color: 'var(--lux-accent)', marginBottom: '0.5rem' }}><LayoutGrid size={24}/></div>
                    <div style={{ fontWeight: 800 }}>{inv.name}</div>
                    <div style={{ fontSize: '0.65rem', color: 'var(--lux-muted)', marginTop: '0.5rem' }}>COLLECTION</div>
                 </div>
               ))}
               {inventories.length === 0 && <div style={{ gridColumn: '1/-1', textAlign: 'center', padding: '3rem', border: '1px dashed var(--lux-border)', borderRadius: '12px', color: 'var(--lux-muted)' }}>No inventories created yet.</div>}
            </div>
          </div>

          <div style={{ marginBottom: '4rem' }}>
             <h2 className="chars-title">Active Data Ingestion Sources</h2>
             <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                {activeGroups.length === 0 ? (
                  <p style={{ color: 'var(--lux-muted)' }}>No groups currently being tracked. <span style={{ color: 'var(--lux-accent)', cursor: 'pointer' }} onClick={() => navigate('/onboarding/sync')}>Link now</span></p>
                ) : activeGroups.map(g => (
                  <div key={g.id} style={{ padding: '1.25rem', border: '1px solid var(--lux-border)', borderRadius: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontWeight: 600 }}>{g.subject}</div>
                      <div style={{ fontSize: '0.65rem', color: 'var(--lux-accent)', fontWeight: 800 }}>RECEIVING INTEL</div>
                    </div>
                    <button 
                      className="lux-btn" 
                      style={{ fontSize: '0.65rem', border: '1px solid var(--lux-border)' }} 
                      disabled={broadcasting === g.id}
                      onClick={() => handleBroadcast(g.id)}
                    >
                      {broadcasting === g.id ? 'Sending...' : 'Blast Sync Message'}
                    </button>
                  </div>
                ))}
             </div>
          </div>
        </div>

        <aside>
          <div style={{ marginBottom: '3rem' }}>
             <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                <h2 className="chars-title">Sourcing Radar</h2>
                <button className="lux-btn" style={{ fontSize: '0.7rem' }} onClick={createWantedCar}>+ Add Target</button>
             </div>
             {alerts.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                   {alerts.map(a => (
                     <div key={a.id} style={{ padding: '1rem', background: 'var(--lux-border)', borderRadius: '12px' }}>
                        <div style={{ fontSize: '0.65rem', fontWeight: 800, color: 'var(--lux-accent)', marginBottom: '0.5rem' }}>{a.alert_type.replace('_', ' ')}</div>
                        <div style={{ fontWeight: 600, fontSize: '0.9rem', marginBottom: '0.5rem' }}>{a.message}</div>
                        <button className="lux-btn" style={{ width: '100%', fontSize: '0.7rem' }} onClick={() => navigate(`/car/${a.car_id}`)}>View Match</button>
                     </div>
                   ))}
                </div>
             ) : (
                <div style={{ padding: '2rem', textAlign: 'center', border: '1px dashed var(--lux-border)', borderRadius: '12px', color: 'var(--lux-muted)' }}>
                   No alerts currently active. Keep your Radar updated.
                </div>
             )}
          </div>
          <div style={{ padding: '2rem', background: 'var(--lux-border)', borderRadius: '20px' }}>
            <h3 className="chars-title">Profile Settings</h3>
            <div style={{ marginBottom: '2rem' }}>
              <div style={{ fontSize: '0.6rem', color: 'var(--lux-muted)', textTransform: 'uppercase', marginBottom: '0.2rem' }}>Canvasser Identity</div>
              <div style={{ fontWeight: 700 }}>Alpha User #001</div>
            </div>
            
            <div style={{ marginBottom: '2rem' }}>
              <h4 style={{ fontSize: '0.75rem', textTransform: 'uppercase', color: 'var(--lux-muted)', marginBottom: '1rem' }}>Display Preferences</h4>
              <div className="theme-toggles" style={{ marginBottom: '1rem' }}>
                <div className="toggle-pill" style={{ width: '100%', justifyContent: 'space-between' }}>
                  <button className={`toggle-item ${uiMode === 'standard' ? 'active' : ''}`} style={{ flex: 1 }} onClick={() => setUiMode('standard')}>Standard</button>
                  <button className={`toggle-item ${uiMode === 'premium' ? 'active' : ''}`} style={{ flex: 1 }} onClick={() => setUiMode('premium')}><Crown size={12} style={{marginRight: 4}}/> Premium</button>
                </div>
              </div>
              <div className="theme-toggles">
                <div className="toggle-pill" style={{ width: '100%', justifyContent: 'space-between' }}>
                  <button className={`toggle-item ${colorMode === 'dark' ? 'active' : ''}`} style={{ flex: 1, display: 'flex', justifyContent: 'center' }} onClick={() => setColorMode('dark')}><Moon size={14}/></button>
                  <button className={`toggle-item ${colorMode === 'light' ? 'active' : ''}`} style={{ flex: 1, display: 'flex', justifyContent: 'center' }} onClick={() => setColorMode('light')}><Sun size={14}/></button>
                </div>
              </div>
            </div>
            <button className="lux-btn" style={{ width: '100%', marginBottom: '1rem' }} onClick={() => { localStorage.clear(); window.location.href = '/'; }}>Logout Session</button>
            <button className="lux-btn" style={{ width: '100%', marginBottom: '1rem', color: '#ef4444', borderColor: 'rgba(239, 68, 68, 0.2)' }} onClick={handleDisconnect}>Disconnect WhatsApp</button>
            <button className="lux-btn lux-btn-primary" style={{ width: '100%' }} onClick={() => navigate('/onboarding/sync')}>Update WhatsApp</button>
          </div>
        </aside>
      </div>
    </div>
  );
};

const InventoryDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [data, setData] = useState(null);

  useEffect(() => {
    api.get(`/inventories/${id}/items`).then(res => setItems(res.data || []));
    // In a real app we'd fetch inventory metadata here too
  }, [id]);

  return (
    <div className="lux-container">
      <button onClick={() => navigate(-1)} style={{ background: 'transparent', border: 'none', color: 'var(--lux-muted)', display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '2rem', cursor: 'pointer' }}><ArrowLeft size={16}/> Back to Space</button>
      <div className="detail-header">
        <h1 className="serif" style={{ fontSize: '2.5rem', fontWeight: 300 }}>Inventory Collection</h1>
        <p style={{ color: 'var(--lux-muted)' }}>{items.length} strictly selected vehicles in this collection.</p>
      </div>

      <div className="lux-grid" style={{ marginTop: '3rem' }}>
        {items.map(car => (
          <div key={car.id} className="lux-card" onClick={() => navigate(`/car/${car.id}`)} style={{ cursor: 'pointer' }}>
             <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1rem' }}>
               <span style={{ fontSize: '0.6rem', color: 'var(--lux-accent)', fontWeight: 800 }}>{car.condition}</span>
               <span style={{ fontSize: '0.6rem', color: 'var(--lux-muted)' }}>{car.city}</span>
             </div>
             <h3 style={{ fontSize: '1.25rem', fontWeight: 300 }}>{car.model}</h3>
             <div className="lux-card-price">{car.price_text}</div>
             <button className="lux-btn" style={{ width: '100%', marginTop: '1.5rem' }}>Details</button>
          </div>
        ))}
        {items.length === 0 && <p style={{ color: 'var(--lux-muted)' }}>This inventory is currently empty.</p>}
      </div>
    </div>
  );
};

function AppContent() {
  const [authenticated, setAuthenticated] = useState(!!localStorage.getItem('token'));
  const [uiMode, setUiMode] = useState(localStorage.getItem('uiMode') || 'premium');
  const [colorMode, setColorMode] = useState(localStorage.getItem('colorMode') || 'dark');
  const [notifications, setNotifications] = useState([]);
  const navigate = useNavigate();

  useEffect(() => {
    localStorage.setItem('uiMode', uiMode);
    localStorage.setItem('colorMode', colorMode);
  }, [uiMode, colorMode]);

  useEffect(() => {
    if (authenticated) {
        const user = JSON.parse(localStorage.getItem('user'));
        const socket = io(API_URL.replace('/api/intel', ''), {
            query: { userId: user?.id }
        });

        socket.on('NEW_AD', (ad) => {
            console.log('🚀 New Ad Received via WS!', ad);
            toast.success(`New car found: ${ad.model}`, { icon: '🚗', duration: 4000 });
        });

        socket.on('NEW_ALERT', (alert) => {
            console.log('🔔 New Alert for you!', alert);
            setNotifications(prev => [{ ...alert, timestamp: new Date() }, ...prev]);
            toast(`Smart Match: ${alert.type === 'WANTED_MATCH' ? 'A car you want just appeared!' : 'Potential buyer found!'}`, { icon: '🔔', duration: 6000 });
        });

        return () => socket.disconnect();
    }
  }, [authenticated]);

  const onAuthComplete = (user) => {
    setAuthenticated(true);
    navigate('/onboarding/intro');
  };

  const handleLogout = () => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    setAuthenticated(false);
    navigate('/onboarding');
  };

  return (
    <div className={`luxury-theme ${colorMode === 'light' ? 'light-mode' : ''} ${uiMode === 'standard' ? 'standard-ui' : ''}`}>
      {authenticated && (
        <Navbar 
          uiMode={uiMode} 
          setUiMode={setUiMode} 
          colorMode={colorMode} 
          setColorMode={setColorMode} 
          onLogout={handleLogout}
        />
      )}
      
      <Routes>
        {/* Onboarding & Auth Routes */}
        <Route path="/onboarding" element={<AuthSelector onSelect={(type) => navigate(`/onboarding/${type.toLowerCase()}`)} />} />
        
        <Route path="/onboarding/login" element={<AuthForm type="LOGIN" onComplete={onAuthComplete} onBack={() => navigate('/onboarding')} />} />
        <Route path="/onboarding/signup" element={<AuthForm type="SIGNUP" onComplete={onAuthComplete} onBack={() => navigate('/onboarding')} />} />

        <Route path="/onboarding/intro" element={<IntroCarousel onComplete={() => navigate('/onboarding/sync')} />} />
        <Route path="/onboarding/sync" element={<WhatsAppConnection onComplete={() => navigate('/onboarding/permission')} onSkip={() => navigate('/onboarding/permission')} />} />
        <Route path="/onboarding/permission" element={<PermissionGate onGrant={() => navigate('/onboarding/groups')} />} />
        <Route path="/onboarding/groups" element={<GroupSelector onComplete={() => {}} />} />

        {/* Protected Dashboard Routes */}
        <Route path="/" element={authenticated ? <CarRegistry uiMode={uiMode} /> : <Navigate to="/onboarding" />} />
        <Route path="/car/:id" element={authenticated ? <CarDetail /> : <Navigate to="/onboarding" />} />
        <Route path="/myspace" element={authenticated ? <MySpace uiMode={uiMode} setUiMode={setUiMode} colorMode={colorMode} setColorMode={setColorMode} /> : <Navigate to="/onboarding" />} />
        <Route path="/faq" element={authenticated ? <FAQPage /> : <Navigate to="/onboarding" />} />
        <Route path="/contact" element={authenticated ? <ContactUs /> : <Navigate to="/onboarding" />} />
        
        <Route path="/inventory/:id" element={authenticated ? <InventoryDetail /> : <Navigate to="/onboarding" />} />
        {/* Fallback */}
        <Route path="*" element={<Navigate to={authenticated ? "/" : "/onboarding"} />} />
      </Routes>
    </div>
  );
}

function App() {
  return (
    <Router>
      <AppContent />
      <Toaster position="bottom-right" reverseOrder={false} />
    </Router>
  );
}

export default App;
