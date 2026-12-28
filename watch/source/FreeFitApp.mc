import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

//! FreeFit's timer on the wrist. The phone sends each timer as it starts (see PhoneLink); from
//! there the watch counts down and buzzes by itself, whether or not the phone is still awake.
class FreeFitApp extends Application.AppBase {
    private var _model as TimerModel;
    private var _clock as Countdown;
    private var _link as PhoneLink;

    function initialize() {
        AppBase.initialize();
        _model = new TimerModel();
        _clock = new Countdown(_model);
        _link = new PhoneLink(_model, _clock);
    }

    function onStart(state as Dictionary?) as Void {
        _clock.start();
        _link.start();
    }

    function onStop(state as Dictionary?) as Void {
        _link.stop();
        _clock.stop();
    }

    function getInitialView() as [Views] or [Views, InputDelegates] {
        return [new TimerView(_model, _link), new TimerDelegate()];
    }
}
