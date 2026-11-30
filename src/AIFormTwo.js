import React, { useEffect, useState, useCallback } from 'react';
import axios from 'axios';
import moment from 'moment';
import DatePicker from 'react-datepicker';
import 'react-datepicker/dist/react-datepicker.css';
import { GoogleReCaptchaProvider, useGoogleReCaptcha } from 'react-google-recaptcha-v3';
import {
  clearBookedDatesCache,
  getBookedDates,
  seedBookedDatesCache,
} from './bookedDatesApi';

const API_BASE = process.env.REACT_APP_API_BASE || 'http://localhost:5000';

// Bookable window: January 25 through April 30, 2027.
const FIRST_AVAILABLE_DATE = new Date(2027, 0, 25);
const LAST_AVAILABLE_DATE = new Date(2027, 3, 30);

function AIFormTwo() {
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [email, setEmail] = useState('');
  const [yourCompany, setYourCompany] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');

  const [time, setTime] = useState('');
  const [time2, setTime2] = useState('');

  const [classDate, setClassDate] = useState(null); // Date objects
  const [classDate2, setClassDate2] = useState(null);

  const [bookedDates, setBookedDates] = useState({});
  const [termsChecked, setTermsChecked] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const { executeRecaptcha } = useGoogleReCaptcha();

  // --------------------------------------------------
  // Constants & helpers
  // --------------------------------------------------
  // 4-hour course, taken as two separate 2-hour sessions.
  const timeSlots = [
    '9am-11am',
    '2pm-4pm',
  ];
  const formatKey = (d) => moment(d).format('MM/DD/YYYY');

  const slotsForDate = (d) => (d ? timeSlots : []);

  // Raw booked slots (from backend) for this date key
  const getBookedForDate = (d) => {
    if (!d) return [];
    const key = formatKey(d);
    return bookedDates?.[key] ?? [];
  };

  // Raw count used to decide if the whole day is full (no string-matching needed)
  const getRawBookedCount = (d) => getBookedForDate(d).length;

  // Dropdown disables only the applicable slots that are booked (intersection)
  const getDisabledTimes = (d) => {
    const booked = new Set(getBookedForDate(d));
    return slotsForDate(d).filter((s) => booked.has(s));
  };

  // Time options shown for a specific date (hide Friday-only slot on other days)
  const getAvailableTimeSlots = (d) => {
    if (!d) return [];
    const applicable = slotsForDate(d);
    const disabledSet = new Set(getDisabledTimes(d));
    return applicable.filter((slot) => !disabledSet.has(slot));
  };

  // The ONLY thing that disables a DAY: raw count vs required
  const isBeforeFirstClass = (date) =>
    moment(date).startOf('day').isBefore(moment(FIRST_AVAILABLE_DATE).startOf('day'));

  const isAfterLastClass = (date) =>
    moment(date).startOf('day').isAfter(moment(LAST_AVAILABLE_DATE).startOf('day'));

  const isDateDisabled = (date) => {
    if (!date) return false;
    if (isBeforeFirstClass(date) || isAfterLastClass(date)) return true;
    const wd = moment(date).isoWeekday();
    if (wd >= 6) return true; // weekends
    const rawCount = getRawBookedCount(date);
    return rawCount > 0;
  };

  // Visual classes (purely cosmetic; do NOT block clicks)
  const getDayClassName = (date) => {
    if (!date) return '';
    const wd = moment(date).isoWeekday();
    if (wd >= 6) return '';
    const rawCount = getRawBookedCount(date);
    if (rawCount > 0) return 'fully-booked';
    return '';
  };

  // --------------------------------------------------
  // Fetch booked map and cache
  // --------------------------------------------------
  const updateValidDates = useCallback(async () => {
    try {
      const map = await getBookedDates(API_BASE);
      setBookedDates(map);
      sessionStorage.setItem('bookedDates', JSON.stringify(map));

      // Optional: compute preview list of next 7 selectable weekdays (not required for UI)
      const preview = [];
      let cursor = moment(FIRST_AVAILABLE_DATE);
      let guard = 0;
      while (preview.length < 7 && guard < 60) {
        // skip weekends
        while (cursor.isoWeekday() > 5) cursor = cursor.clone().add(1, 'day');
        const key = cursor.format('MM/DD/YYYY');
        const cnt = (map[key] ?? []).length;
        if (cnt < 1 && !cursor.isBefore(moment(FIRST_AVAILABLE_DATE), 'day')) preview.push(key);
        cursor = cursor.clone().add(1, 'day');
        guard++;
      }
    } catch (err) {
      console.error('❌ Error fetching /api/booked-dates:', err);
      const cachedBooked = sessionStorage.getItem('bookedDates');
      if (cachedBooked) setBookedDates(JSON.parse(cachedBooked));
    }
  }, []);

  useEffect(() => {
    document.title = 'AI for Business';
    // Load any cached map first for snappy UI, then refresh
    const bd = sessionStorage.getItem('bookedDates');
    if (bd) {
      const parsed = JSON.parse(bd);
      setBookedDates(parsed);
      seedBookedDatesCache(parsed);
    }
    updateValidDates();
  }, [updateValidDates]);

  // --------------------------------------------------
  // Submit
  // --------------------------------------------------
  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    setErrorMessage('');

    if (!executeRecaptcha) {
      setErrorMessage(
        'reCAPTCHA is not ready. Please refresh the page and try again.'
      );
      setIsLoading(false);
      return;
    }

    try {
      const recaptchaToken = await executeRecaptcha('submit_form');

      // Availability check: send MM/DD/YYYY (DB key)
      const key1 = classDate ? formatKey(classDate) : null;
      const key2 = classDate2 ? formatKey(classDate2) : null;

      const [a1, a2] = await Promise.all([
        axios.post(`${API_BASE}/api/check-availability`, { classDate: key1, time }),
        axios.post(`${API_BASE}/api/check-availability`, { classDate: key2, time: time2 }),
      ]);

      const errs = [];
      if (!a1.data.available) errs.push(`❌ Date **${key1}** and Time **${time}** are already booked.`);
      if (!a2.data.available) errs.push(`❌ Date **${key2}** and Time **${time2}** are already booked.`);
      if (errs.length) {
        setErrorMessage(errs.join('\n'));
        setIsLoading(false);
        return;
      }

      // Final submission: send YYYY-MM-DD (backend converts for HubSpot & Mongo)
      const payload = {
        firstName, lastName, email, yourCompany, phoneNumber,
        time, time2,
        classDate: classDate ? moment(classDate).format('YYYY-MM-DD') : null,
        classDate2: classDate2 ? moment(classDate2).format('YYYY-MM-DD') : null,
        recaptchaToken,
      };

      await axios.post(`${API_BASE}/api/intro-to-ai-payment`, payload, {
        withCredentials: true,
        headers: { 'Content-Type': 'application/json' },
      });


      // Clear cache and refresh availability
      sessionStorage.removeItem('bookedDates');
      clearBookedDatesCache();
      const freshMap = await getBookedDates(API_BASE, { forceRefresh: true });
      setBookedDates(freshMap);
      sessionStorage.setItem('bookedDates', JSON.stringify(freshMap));

      setIsSubmitted(true);
      window.top.location.href = 'https://ka.kableacademy.com/techcred-registration-thank-you';
    } catch (err) {
      console.error(err);
      if (err?.response?.status === 429) {
        setErrorMessage(
          'Too many requests right now. Please wait 1-2 minutes and try again.'
        );
      } else {
        setErrorMessage('❌ An error occurred. Please try again.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  // --------------------------------------------------
  // JSX
  // --------------------------------------------------
  return (
    <GoogleReCaptchaProvider reCaptchaKey={process.env.REACT_APP_SITE_KEY}>
      {isLoading ? (
        <div className="loading-screen" style={{ textAlign: 'center', padding: 50 }}>
          <p>Loading, please wait...</p>
        </div>
      ) : isSubmitted ? (
        <div style={{
          width: '100vw', height: '100vh', backgroundColor: 'black',
          display: 'flex', justifyContent: 'center', alignItems: 'center',
          color: 'white', fontSize: 24
        }}>
          Thank you! Redirecting...
        </div>
      ) : (
        <div className="App py-3" id="my-react-form">
          <div className="container">
            <form className="row g-3" onSubmit={handleSubmit}>
              <div className="col-6">
                <label className="form-label">First Name</label>
                <input className="form-control" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
              </div>
              <div className="col-6">
                <label className="form-label">Last Name</label>
                <input className="form-control" value={lastName} onChange={(e) => setLastName(e.target.value)} required />
              </div>
              <div className="col-6">
                <label className="form-label">Company Name</label>
                <input className="form-control" value={yourCompany} onChange={(e) => setYourCompany(e.target.value)} required />
              </div>
              <div className="col-6">
                <label className="form-label">Phone Number</label>
                <input className="form-control" value={phoneNumber} onChange={(e) => setPhoneNumber(e.target.value)} required />
              </div>
              <div className="col-12">
                <label className="form-label">Email</label>
                <input type="email" className="form-control" value={email} onChange={(e) => setEmail(e.target.value)} required />
              </div>

              <div className="col-12">
                <small style={{ display: 'block', marginBottom: 6 }}>
                  Grayed out dates are unavailable.
                </small>
              </div>
              <div className="col-md-6">
                <label className="form-label date-picker">Class Date 1</label>
                <DatePicker
                  selected={classDate}
                  onChange={(d) => setClassDate(d)}
                  dateFormat="MM/dd/yyyy"
                  minDate={FIRST_AVAILABLE_DATE}
                  maxDate={LAST_AVAILABLE_DATE}
                  openToDate={classDate || FIRST_AVAILABLE_DATE}
                  filterDate={(d) => !isDateDisabled(d)}   // IMPORTANT: negate to disable
                  dayClassName={getDayClassName}
                  className="form-control"
                  placeholderText="Select a date"
                  required
                />
              </div>
              <div className="col-md-6">
                <label className="form-label">Class Time 1</label>
                <select className="form-select" value={time} onChange={(e) => setTime(e.target.value)} required>
                  <option value="">Select a time</option>
                  {getAvailableTimeSlots(classDate).map((s) => (
                    <option key={s} value={s} disabled={getDisabledTimes(classDate).includes(s)}>{s}</option>
                  ))}
                </select>
              </div>

              <div className="col-md-6">
                <label className="form-label date-picker">Class Date 2</label>
                <DatePicker
                  selected={classDate2}
                  onChange={(d) => setClassDate2(d)}
                  dateFormat="MM/dd/yyyy"
                  minDate={FIRST_AVAILABLE_DATE}
                  maxDate={LAST_AVAILABLE_DATE}
                  openToDate={classDate2 || FIRST_AVAILABLE_DATE}
                  filterDate={(d) => !isDateDisabled(d)}
                  dayClassName={getDayClassName}
                  className="form-control"
                  placeholderText="Select a date"
                  required
                />
              </div>
              <div className="col-md-6">
                <label className="form-label">Class Time 2</label>
                <select className="form-select" value={time2} onChange={(e) => setTime2(e.target.value)} required>
                  <option value="">Select a time</option>
                  {getAvailableTimeSlots(classDate2).map((s) => (
                    <option key={s} value={s} disabled={getDisabledTimes(classDate2).includes(s)}>{s}</option>
                  ))}
                </select>
              </div>

              <div className="col-12">
                <div className="form-check">
                  <input className="form-check-input" type="checkbox" checked={termsChecked} onChange={(e) => setTermsChecked(e.target.checked)} required />
                  <label className="form-check-label">
                    By providing your contact information and checking the box, you agree that Kable Academy may contact you...
                    <a href="https://kableacademy.com/private-policy/"> Privacy Policy.</a>
                  </label>
                </div>
              </div>

              <div className="col-12">
                {errorMessage && (
                  <div className="alert alert-danger" style={{ marginTop: 10, whiteSpace: 'pre-line', fontWeight: 'bold' }}>
                    {errorMessage}
                  </div>
                )}
                <button type="submit" className="btn">Submit</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </GoogleReCaptchaProvider>
  );
}

export default AIFormTwo;
