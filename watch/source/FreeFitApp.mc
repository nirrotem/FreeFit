import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

//! FreeFit on the wrist: the rest that is running, the set that comes next, and a button that
//! marks it done. The phone sends the day's workout and each timer as it starts (see PhoneLink);
//! from there the watch carries on by itself, whether or not the phone is still awake.
class FreeFitApp extends Application.AppBase {
    private var _timer as TimerModel;
    private var _workout as WorkoutModel;
    private var _clock as Countdown;
    private var _link as PhoneLink;
    private var _session as Session;

    function initialize() {
        AppBase.initialize();
        _timer = new TimerModel();
        _workout = new WorkoutModel();
        _clock = new Countdown(_timer);
        _link = new PhoneLink(_timer, _workout, _clock);
        _session = new Session(_timer, _workout, _clock, _link);
        _clock.session = _session;
        _clock.link = _link;
        _link.session = _session;
    }

    function onStart(state as Dictionary?) as Void {
        _session.restore();
        _clock.start();
        _link.start();
    }

    function onStop(state as Dictionary?) as Void {
        _link.stop();
        _clock.stop();
    }

    function getInitialView() as [Views] or [Views, InputDelegates] {
        return [new WorkoutView(_timer, _workout, _session, _link), new WorkoutDelegate(_session)];
    }
}
